"use strict";
// Ties the data sources together: which repos to watch, worktrees, todos,
// live hook events, quests, and the sample-data fallback.

const path = require("node:path");
const { collect, prsStale, resolveRepos, repoRoot, worktreeTop, tilde } = require("./collect");
const { recentSessionRepos, scanCommonFolders } = require("./discover");
const { demoData, demoTodos, demoLinks, DEMO_CATEGORIES } = require("./demo");
const H = require("./home");

// Sample towns get sample grass, never your real ledger.
const demoWins = (todos) => H.summarizeCompletions([
  ...todos.filter((t) => t.done).map((t) => ({ area: t.area })),
  ...Array.from({ length: 9 }, (_, i) => ({ area: ["Home", "Health", null][i % 3] })),
]);

// What the page needs: category names per repo, in config order.
const catNames = (map) => Object.fromEntries(Object.entries(map || {}).map(([r, list]) => [r, list.map((c) => c.name)]));

const ROOTS_TTL_MS = 60 * 1000;
const FRESH_MS = 4000; // reuse worktree data this long before re-reading git

class Town {
  constructor({ demo = false, dirs = [], cwd = process.cwd() } = {}) {
    this.forceDemo = demo;
    this.dirs = dirs; // explicit CLI arguments win over config
    this.cwd = cwd;
    this.live = new Map(); // worktree path -> { state, at }
    this.hookRepos = new Set();
    this.subs = new Set();
    this._roots = null;
    this._rootsAt = 0;
    this.wt = null; // latest worktree data: { d, roots, at, prsPending }
    this._refreshing = null;
    this.progress = { step: "start" };
  }

  setProgress(p) { this.progress = p; this.broadcast(JSON.stringify({ progress: p })); }

  // Re-read worktrees. Resolves after the fast pass (git only, PR states
  // from cache); fresh PR states follow in the background, then the page is
  // told to refresh and a snapshot is saved for instant starts next time.
  refresh() {
    if (this._refreshing) return this._refreshing;
    this._refreshing = (async () => {
      const cfg = H.loadConfig();
      const first = !this.wt;
      // First load: report progress per repo so the loading screen's bus can
      // stop at each repo's building as it finishes.
      if (first) this.setProgress({ step: "repos", repos: [] });
      const roots = await this.roots();
      const stops = roots.map((r) => ({ name: path.basename(r), n: null }));
      if (first) this.setProgress({ step: "worktrees", repos: stops });
      const onRepo = first ? (r, n) => { const s = stops[roots.indexOf(r)]; if (s) s.n = n; this.setProgress({ step: "worktrees", repos: stops }); } : null;
      const opts = { live: this.live, claude: cfg.sources.claude, max: cfg.maxWorktrees, categories: cfg.repoCategories };
      const ghOn = cfg.sources.gh !== false;
      const d = await collect(roots, { ...opts, onRepo, gh: ghOn ? "cached" : false });
      const needPrs = ghOn && roots.some(prsStale);
      this.wt = { d, roots, at: Date.now(), prsPending: needPrs };
      if (first) this.setProgress({ step: needPrs ? "prs" : "done", repos: stops, worktrees: d.agents.length });
      if (needPrs) {
        collect(roots, { ...opts, gh: true }).then((full) => {
          this.wt = { d: full, roots, at: Date.now(), prsPending: false };
          this.setProgress({ step: "done", repos: stops, worktrees: full.agents.length });
          this.saveSnapshot();
          this.broadcast("refresh");
        }).catch(() => {});
      } else this.saveSnapshot();
      if (first) this.broadcast("refresh");
    })().finally(() => { this._refreshing = null; });
    return this._refreshing;
  }

  saveSnapshot() {
    if (!this.wt) return;
    try { H.writeJson("snapshot.json", { at: new Date(this.wt.at).toISOString(), roots: this.wt.roots, agents: this.wt.d.agents, hiddenWorktrees: this.wt.d.hiddenWorktrees, gh: this.wt.d.gh }); } catch {}
  }

  // Next read re-checks git (after a hook event, a config change, etc.).
  stale() { if (this.wt) this.wt.at = 0; }

  async roots() {
    if (this._roots && Date.now() - this._rootsAt < ROOTS_TTL_MS) return this._roots;
    const cfg = H.loadConfig();
    const want = [];
    if (this.dirs.length) want.push(...this.dirs);
    else want.push(...cfg.repos);
    let roots = await resolveRepos(want);
    // The folder you happen to run from only counts if it's inside a repo.
    // (Scanning its subfolders is for folders you name, not e.g. your home.)
    if (!this.dirs.length) {
      const here = await repoRoot(this.cwd);
      if (here && !roots.includes(here)) roots.unshift(here);
    }
    if (!this.dirs.length && cfg.sources.recentSessions !== false) {
      for (const r of await recentSessionRepos()) if (!roots.includes(r)) roots.push(r);
    }
    for (const r of this.hookRepos) if (!roots.includes(r)) roots.push(r);
    this._roots = roots;
    this._rootsAt = Date.now();
    return roots;
  }

  invalidate() { this._rootsAt = 0; this.stale(); this.broadcast("refresh"); }

  quests(cfg, state, nRepos, nTodos, nLinks) {
    return {
      grow: nRepos >= 2,
      tabs: nLinks >= 5,
      ground: nTodos > 0,
      wake: !!state.lastHookAt,
      phone: !!state.lastRemoteAt,
      morning: !!cfg.morning,
    };
  }

  async data() {
    const cfg = H.loadConfig();
    const state = H.loadState();
    if (this.forceDemo) {
      const d = demoData();
      const todos = demoTodos();
      return { ...d, todos, links: demoLinks(), linksEver: 9, sample: "demo", config: { city: cfg.city, categories: cfg.categories, repoCategories: catNames(DEMO_CATEGORIES), categoryFloorMin: 3 }, smallWins: demoWins(todos), quests: { grow: true, tabs: true, ground: true, wake: true, phone: true, morning: true }, repos: [] };
    }
    // Worktrees: in-memory if fresh; otherwise re-read (fast). On a cold
    // start, answer right away from the last snapshot, or with a loading
    // state, while the first read runs.
    let d, roots, extra = {};
    if (!this.wt) {
      const p = this.refresh();
      const snap = H.readJson("snapshot.json", null);
      const quick = await Promise.race([p.then(() => true), new Promise((r) => setTimeout(() => r(false), 250))]);
      if (!quick) {
        if (snap && Array.isArray(snap.agents)) { d = { agents: snap.agents, hiddenWorktrees: snap.hiddenWorktrees || 0, gh: snap.gh }; roots = snap.roots || []; extra = { stale: true, snapshotAt: snap.at }; }
        else { d = { agents: [], hiddenWorktrees: 0, gh: true }; roots = []; extra = { loading: true, progress: this.progress }; }
      }
    } else if (Date.now() - this.wt.at > FRESH_MS) await this.refresh();
    if (!d) { d = this.wt.d; roots = this.wt.roots; if (this.wt.prsPending) extra = { prsPending: true }; }
    const todos = H.loadTodos(cfg);
    let smallWins;
    try { smallWins = H.syncCompletions(todos); } catch { smallWins = H.summarizeCompletions((H.loadCompletions() || {}).entries); }
    const allLinks = H.loadLinks();
    const links = allLinks.filter((l) => !l.archived);
    const base = {
      config: { city: cfg.city, exists: cfg.exists, todoSource: cfg.todoSource, todosFile: tilde(H.mdPath(cfg)), home: tilde(H.home()), categories: cfg.categories, repoCategories: catNames(cfg.repoCategories), categoryFloorMin: cfg.categoryFloorMin },
      smallWins,
      repos: roots.map((r) => ({ name: path.basename(r), path: tilde(r) })),
      quests: this.quests(cfg, state, roots.length, todos.length, allLinks.length),
      links, linksEver: allLinks.length,
      ghWanted: cfg.sources.gh !== false,
    };
    if (!extra.loading && !d.agents.length && !todos.length && !links.length) {
      // Nothing of yours yet: show the sample town, clearly labelled.
      const sample = demoTodos();
      return { ...demoData(), ...base, todos: sample, smallWins: demoWins(sample), links: demoLinks(), demo: true, sample: "empty" };
    }
    return { generatedAt: new Date().toISOString(), demo: false, ...d, ...base, ...extra, todos, sample: null };
  }

  // A Claude Code hook told us something happened in `cwd`.
  async hook({ event, cwd }) {
    if (typeof cwd !== "string" || !path.isAbsolute(cwd)) return false;
    const state = { SessionStart: "stopped", UserPromptSubmit: "working", PreToolUse: "working", PostToolUse: "working", Notification: "waiting", Stop: "stopped", SessionEnd: "stopped" }[event];
    if (!state) return false;
    const root = await repoRoot(cwd);
    if (!root) return false;
    // Attribute the event to the worktree containing cwd.
    const top = (await worktreeTop(cwd)) || cwd;
    this.live.set(top, { state, at: Date.now() });
    this.stale();
    if (!this.hookRepos.has(root)) { this.hookRepos.add(root); this._rootsAt = 0; }
    const st = H.loadState();
    if (!st.lastHookAt || Date.now() - Date.parse(st.lastHookAt) > 60e3) H.saveState({ lastHookAt: new Date().toISOString() });
    this.broadcast("refresh");
    return true;
  }

  noteRemote() {
    const st = H.loadState();
    if (!st.lastRemoteAt || Date.now() - Date.parse(st.lastRemoteAt) > 3600e3) H.saveState({ lastRemoteAt: new Date().toISOString() });
  }

  async candidates() {
    const roots = await this.roots();
    const found = await scanCommonFolders();
    return found.filter((r) => !roots.includes(r)).map((r) => ({ name: path.basename(r), path: r, display: tilde(r) }));
  }

  subscribe(fn) { this.subs.add(fn); return () => this.subs.delete(fn); }
  broadcast(msg) { for (const fn of this.subs) { try { fn(msg); } catch {} } }
}

module.exports = { Town };
