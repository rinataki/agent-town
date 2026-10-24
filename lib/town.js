"use strict";
// Ties the data sources together: which repos to watch, worktrees, todos,
// live hook events, quests, and the sample-data fallback.

const path = require("node:path");
const { collect, resolveRepos, repoRoot, worktreeTop, tilde } = require("./collect");
const { recentSessionRepos, scanCommonFolders } = require("./discover");
const { demoData, demoTodos, demoLinks } = require("./demo");
const H = require("./home");

const ROOTS_TTL_MS = 60 * 1000;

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
  }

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

  invalidate() { this._rootsAt = 0; this.broadcast("refresh"); }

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
      return { ...d, todos: demoTodos(), links: demoLinks(), linksEver: 9, sample: "demo", config: { city: cfg.city }, quests: { grow: true, tabs: true, ground: true, wake: true, phone: true, morning: true }, repos: [] };
    }
    const roots = await this.roots();
    const d = await collect(roots, { live: this.live, gh: cfg.sources.gh, claude: cfg.sources.claude, max: cfg.maxWorktrees });
    const todos = H.loadTodos(cfg);
    const allLinks = H.loadLinks();
    const links = allLinks.filter((l) => !l.archived);
    const base = {
      config: { city: cfg.city, exists: cfg.exists, todoSource: cfg.todoSource, todosFile: tilde(H.mdPath(cfg)), home: tilde(H.home()) },
      repos: roots.map((r) => ({ name: path.basename(r), path: tilde(r) })),
      quests: this.quests(cfg, state, roots.length, todos.length, allLinks.length),
      links, linksEver: allLinks.length,
      ghWanted: cfg.sources.gh !== false,
    };
    if (!d.agents.length && !todos.length && !links.length) {
      // Nothing of yours yet: show the sample town, clearly labelled.
      return { ...demoData(), ...base, todos: demoTodos(), links: demoLinks(), demo: true, sample: "empty" };
    }
    return { ...d, ...base, todos, sample: null };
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
