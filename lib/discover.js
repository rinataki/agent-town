"use strict";
// Finds repos without asking: from recent Claude Code sessions and from the
// usual "where I keep code" folders. Only directory listings and file
// timestamps are read; transcript contents are never opened.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { repoRoot, encodePath, claudeProjects } = require("./collect");

const COMMON_DIRS = ["code", "Code", "Developer", "dev", "projects", "Projects", "src", "repos", "GitHub", "github", "workspace", "work", "git"];

// Claude Code's folder names are lossy ("/" and "." both become "-"), so
// rebuild the path by walking the real file system and keeping the branch
// whose encoded name matches.
function decodeProjectDir(encoded) {
  let roots;
  if (process.platform === "win32") {
    const m = /^([A-Za-z])--/.exec(encoded);
    if (!m) return null;
    roots = [[m[1] + ":\\", encoded.slice(3)]];
  } else {
    if (!encoded.startsWith("-")) return null;
    roots = [["/", encoded.slice(1)]];
  }
  const walk = (dir, rest, depth) => {
    if (!rest) return dir;
    if (depth > 24) return null;
    let names;
    try { names = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return null; }
    // Longest names first so "my-app" wins over "my".
    names.sort((a, b) => b.length - a.length);
    for (const n of names) {
      const e = encodePath(n);
      if (rest === e) return path.join(dir, n);
      if (rest.startsWith(e + "-")) {
        const hit = walk(path.join(dir, n), rest.slice(e.length + 1), depth + 1);
        if (hit) return hit;
      }
    }
    return null;
  };
  for (const [root, rest] of roots) { const hit = walk(root, rest, 0); if (hit) return hit; }
  return null;
}

function newestMtime(dir) {
  let best = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isFile() && e.name.endsWith(".jsonl")) best = Math.max(best, fs.statSync(path.join(dir, e.name)).mtimeMs);
    }
  } catch {}
  return best;
}

// Repos you've used Claude Code in during the last `days` days, newest first.
async function recentSessionRepos({ days = 21, limit = 40 } = {}) {
  const base = claudeProjects();
  let dirs = [];
  try { dirs = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; }
  const cutoff = Date.now() - days * 864e5;
  const recent = dirs.map((d) => [d, newestMtime(path.join(base, d))]).filter(([, t]) => t > cutoff).sort((a, b) => b[1] - a[1]).slice(0, limit * 3);
  const roots = new Map();
  for (const [d] of recent) {
    const p = decodeProjectDir(d);
    if (!p) continue;
    const r = await repoRoot(p);
    if (r && !roots.has(r)) roots.set(r, true);
    if (roots.size >= limit) break;
  }
  return [...roots.keys()];
}

// Candidate repos one level under the common code folders, for the setup flow.
async function scanCommonFolders(extra = []) {
  const h = os.homedir();
  // Your home folder too: plenty of people keep repos right there. These are
  // only suggestions in "Grow your town", never watched automatically.
  const bases = [...new Set([...COMMON_DIRS.map((d) => path.join(h, d)), h, ...extra])].filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
  const out = new Map();
  for (const b of bases) {
    let kids = [];
    try { kids = fs.readdirSync(b, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")); } catch { continue; }
    const roots = await Promise.all(kids.map((k) => repoRoot(path.join(b, k.name))));
    for (const r of roots) if (r && !out.has(r)) out.set(r, true);
  }
  return [...out.keys()];
}

module.exports = { decodeProjectDir, recentSessionRepos, scanCommonFolders, COMMON_DIRS };
