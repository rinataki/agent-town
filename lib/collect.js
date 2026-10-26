"use strict";
// Gathers worktree state from local git, the optional `gh` CLI, and
// Claude Code's local transcript folder. Nothing here touches the network
// except `gh`, which talks to your own GitHub account if you're signed in.

const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { categoriesFor, matchCategory } = require("./categories");

const WORKING_MS = 2 * 60 * 1000; // transcript touched within 2 minutes => working
const LIVE_MS = 15 * 60 * 1000; // a hook said "working" and hasn't said "stopped" for up to 15 minutes
const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000; // nothing for 3 days => snoozing
const GH_TTL_MS = 60 * 1000;

function run(cmd, args, cwd, timeout = 10000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
      resolve(err ? null : String(stdout));
    });
  });
}

// ---------- repos ----------

async function repoRoot(dir) {
  const out = await run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], dir);
  if (!out) return null;
  const common = out.trim();
  // For a normal repo the common dir is <root>/.git; for a bare repo it is the repo itself.
  return path.basename(common) === ".git" ? path.dirname(common) : common;
}

async function worktreeTop(dir) {
  const out = await run("git", ["rev-parse", "--show-toplevel"], dir);
  return out ? path.resolve(out.trim()) : null;
}

// Each argument may be a repo (or any folder inside one), or a folder that
// contains repos one level down, e.g. ~/code.
async function resolveRepos(dirs) {
  const roots = new Map();
  for (const d of dirs) {
    const abs = path.resolve(d.replace(/^~(?=$|[\\/])/, os.homedir()));
    const root = await repoRoot(abs);
    if (root) { roots.set(root, true); continue; }
    let kids = [];
    try { kids = fs.readdirSync(abs, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")); } catch { continue; }
    const found = await Promise.all(kids.map((k) => repoRoot(path.join(abs, k.name))));
    for (const r of found) if (r) roots.set(r, true);
  }
  return [...roots.keys()];
}

function parseWorktrees(text) {
  const out = [];
  let cur = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("worktree ")) { cur = { path: line.slice(9) }; out.push(cur); continue; }
    if (!cur) continue;
    if (line.startsWith("HEAD ")) cur.head = line.slice(5);
    else if (line.startsWith("branch ")) cur.branch = line.slice(7).replace(/^refs\/heads\//, "");
    else if (line === "bare") cur.bare = true;
    else if (line === "detached") cur.detached = true;
    else if (line.startsWith("prunable")) cur.prunable = true;
  }
  return out;
}

// ---------- GitHub PRs (optional) ----------

let ghOk = null;
const ghCache = new Map();

async function ghAvailable() {
  if (ghOk === null) ghOk = (await run("gh", ["auth", "status"], process.cwd(), 8000)) !== null;
  return ghOk;
}

// Whether PR info for this repo is missing or older than GH_TTL_MS.
const prsStale = (root) => { if (ghOk === false) return false; const hit = ghCache.get(root); return !hit || Date.now() - hit.at >= GH_TTL_MS; };

async function prsFor(root, cachedOnly = false) {
  const hit = ghCache.get(root);
  if (cachedOnly) return hit ? hit.map : new Map();
  if (!(await ghAvailable())) return new Map();
  if (hit && Date.now() - hit.at < GH_TTL_MS) return hit.map;
  const out = await run("gh", ["pr", "list", "--state", "all", "--limit", "200", "--json", "number,state,headRefName,updatedAt,url"], root, 20000);
  const map = new Map();
  if (out) {
    let list = [];
    try { list = JSON.parse(out); } catch {}
    const rank = { OPEN: 3, MERGED: 2, CLOSED: 1 };
    for (const pr of list) {
      const prev = map.get(pr.headRefName);
      const better = !prev || rank[pr.state] > rank[prev.state] || (rank[pr.state] === rank[prev.state] && pr.updatedAt > prev.updatedAt);
      if (better) map.set(pr.headRefName, pr);
    }
  }
  ghCache.set(root, { at: Date.now(), map });
  return map;
}

// ---------- Claude Code activity (optional) ----------

const claudeProjects = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
// Claude Code names each project folder after the session's working directory,
// with every non-alphanumeric character replaced by "-".
const encodePath = (p) => p.replace(/[^a-zA-Z0-9]/g, "-");

function newestJsonl(dir) {
  let best = 0;
  const walk = (d, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isFile() && e.name.endsWith(".jsonl")) {
        try { best = Math.max(best, fs.statSync(p).mtimeMs); } catch {}
      } else if (e.isDirectory() && depth < 1) walk(p, depth + 1);
    }
  };
  walk(dir, 0);
  return best || null;
}

function claudeActivity(wtPath) {
  const base = claudeProjects();
  let real = wtPath;
  try { real = fs.realpathSync(wtPath); } catch {}
  let best = null;
  for (const p of new Set([wtPath, real])) {
    const t = newestJsonl(path.join(base, encodePath(p)));
    if (t && (!best || t > best)) best = t;
  }
  return best;
}

// ---------- status ----------

function statusOf(a, now) {
  if (a.waiting) return "waiting";
  if (a.working) return "working";
  if (a.prState === "OPEN") return "review";
  if (a.prState === "MERGED") return "shipped";
  return now - Date.parse(a.last) < SNOOZE_MS ? "idle" : "snoozing";
}

const tilde = (p) => {
  const h = os.homedir();
  return p.toLowerCase().startsWith(h.toLowerCase()) && /^$|^[\\/]/.test(p.slice(h.length)) ? "~" + p.slice(h.length) : p;
};
const samePath = (a, b) => (process.platform === "win32" || process.platform === "darwin" ? a.toLowerCase() === b.toLowerCase() : a === b);
const norm = (p) => path.resolve(p).replace(/[\\/]+$/, "");

// live: Map of worktree path -> { state: "working" | "waiting" | "stopped", at }
function liveFor(live, wtPath) {
  if (!live) return null;
  for (const [p, v] of live) if (samePath(norm(p), norm(wtPath))) return v;
  return null;
}

// ---------- repo categories (optional) ----------

// The branch work is measured against: origin's default branch, else
// main/master. One lookup per repo per refresh.
async function baseRef(root) {
  const sym = await run("git", ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"], root);
  const cands = [sym && sym.trim(), "main", "master", "origin/main", "origin/master"].filter(Boolean);
  for (const ref of cands) {
    const sha = await run("git", ["rev-parse", "--verify", "-q", ref + "^{commit}"], root);
    if (sha && sha.trim()) return { ref, sha: sha.trim() };
  }
  return null;
}

// Committed changes only change when HEAD or the base moves, so cache them.
const diffCache = new Map(); // "path|head|base" -> [files]
async function changedFiles(wtPath, head, base) {
  const files = new Set();
  if (base && head) {
    const key = `${wtPath}|${head}|${base.sha}`;
    let committed = diffCache.get(key);
    if (!committed) {
      const mb = await run("git", ["merge-base", "HEAD", base.sha], wtPath);
      const out = mb ? await run("git", ["diff", "--name-only", "--no-renames", mb.trim(), "HEAD"], wtPath, 15000) : null;
      committed = out ? out.split("\n").filter(Boolean) : [];
      if (out !== null) {
        if (diffCache.size > 2000) diffCache.clear();
        diffCache.set(key, committed);
      }
    }
    committed.forEach((f) => files.add(f));
  }
  // Uncommitted edits count too, so a brand-new branch finds its area early.
  const dirty = await run("git", ["diff", "--name-only", "--no-renames", "HEAD"], wtPath);
  if (dirty) dirty.split("\n").filter(Boolean).forEach((f) => files.add(f));
  return [...files];
}

async function collectRepo(root, now, opts) {
  const text = await run("git", ["worktree", "list", "--porcelain"], root);
  if (!text) return [];
  const wts = parseWorktrees(text).filter((w) => !w.bare && !w.prunable && fs.existsSync(w.path));
  const repo = path.basename(root).replace(/\.git$/, "");
  const prs = opts.gh === false ? new Map() : await prsFor(root, opts.gh === "cached");
  const cats = categoriesFor(opts.categories, repo);
  const base = cats.length ? await baseRef(root) : null;
  return Promise.all(wts.map(async (w) => {
    const commit = await run("git", ["log", "-1", "--format=%cI"], w.path);
    const commitMs = commit ? Date.parse(commit.trim()) : 0;
    const lv = liveFor(opts.live, w.path);
    let claudeMs = opts.claude === false ? null : claudeActivity(w.path);
    if (lv && (!claudeMs || lv.at > claudeMs)) claudeMs = lv.at;
    const pr = w.branch ? prs.get(w.branch) : null;
    const lastMs = Math.max(commitMs || 0, claudeMs || 0) || now;
    const a = {
      id: crypto.createHash("sha1").update(w.path).digest("hex").slice(0, 12),
      title: w.branch || `${path.basename(w.path)} (detached)`,
      repo,
      branch: w.branch || "",
      path: tilde(w.path),
      fullPath: w.path,
      pr: pr ? pr.number : null,
      prState: pr ? pr.state : null,
      prUrl: pr ? pr.url : null,
      last: new Date(lastMs).toISOString(),
      claudeLast: claudeMs ? new Date(claudeMs).toISOString() : null,
      working: lv ? lv.state === "working" && now - lv.at < LIVE_MS : !!claudeMs && now - claudeMs < WORKING_MS,
      waiting: !!lv && lv.state === "waiting" && now - lv.at < LIVE_MS,
      live: !!lv,
    };
    if (cats.length) {
      const m = matchCategory(cats, { branch: w.branch, files: await changedFiles(w.path, w.head, base) });
      a.category = m ? m.name : null;
      a.categoryBy = m ? m.by : null;
    }
    a.status = statusOf(a, now);
    return a;
  }));
}

// opts: { live, gh, claude, max, categories }
async function collect(roots, opts = {}) {
  const now = Date.now();
  const per = await Promise.all(roots.map((r) => collectRepo(r, now, opts).then((list) => { if (opts.onRepo) opts.onRepo(r, list.length); return list; })));
  let agents = per.flat().sort((a, b) => Date.parse(b.last) - Date.parse(a.last));
  const max = opts.max || 120;
  const hidden = Math.max(0, agents.length - max);
  // Keep the busiest citizens when there are too many to draw.
  if (hidden) {
    const rank = { waiting: 0, working: 1, review: 2 };
    agents = agents.map((a, i) => [a, i]).sort((p, q) => (rank[p[0].status] ?? 3) - (rank[q[0].status] ?? 3) || p[1] - q[1]).slice(0, max).map(([a]) => a);
  }
  return {
    generatedAt: new Date(now).toISOString(),
    demo: false,
    gh: opts.gh === false ? false : ghOk !== false,
    hiddenWorktrees: hidden,
    agents,
  };
}

module.exports = { collect, baseRef, changedFiles, prsStale, resolveRepos, repoRoot, worktreeTop, statusOf, parseWorktrees, encodePath, claudeProjects, tilde };
