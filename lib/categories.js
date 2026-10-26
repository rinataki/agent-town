"use strict";
// Custom categories inside a repo: product areas of a monorepo, e.g. Billing
// in tempohq-node. A branch belongs to a category when it changes files in one
// of the category's folders; if it touches none of them, a keyword at the
// start of a word in the branch name (feat/billing-retry) decides.
//
// config.json:
//   "repoCategories": { "tempohq-node": [
//     { "name": "Billing", "paths": ["packages/billing"], "keywords": ["billing"] } ] }

// No "/" in names: a todo tags a repo category as @repo/Category.
const NAME_RE = /^[\w.\-]{1,40}$/;
const KEYWORD_RE = /^[\w.\-]{1,40}$/;
const REPO_RE = /^[\w.\-]{1,100}$/;
const MAX_PER_REPO = 20;

// "./packages/billing/" -> "packages/billing"; rejects absolute-looking
// junk, "..", and empty paths.
function cleanPath(p) {
  if (typeof p !== "string") return null;
  const s = p.trim().replace(/\\/g, "/").replace(/^(\.\/)+/, "").replace(/^\/+/, "").replace(/\/+$/, "").replace(/\/{2,}/g, "/");
  if (!s || s === "." || s.length > 200 || s.split("/").some((x) => x === ".." || x === ".")) return null;
  return s;
}

const uniq = (list) => [...new Set(list)];

function cleanCategory(c) {
  if (!c || typeof c.name !== "string" || !NAME_RE.test(c.name.trim())) return null;
  const paths = uniq((Array.isArray(c.paths) ? c.paths : []).map(cleanPath).filter(Boolean)).slice(0, 20);
  const keywords = uniq((Array.isArray(c.keywords) ? c.keywords : []).map((k) => (typeof k === "string" ? k.trim().toLowerCase() : "")).filter((k) => KEYWORD_RE.test(k))).slice(0, 20);
  return { name: c.name.trim(), paths, keywords };
}

// Whatever is in config.json -> { repo: [ {name, paths, keywords} ] }.
function cleanRepoCategories(obj) {
  const out = {};
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
  for (const [repo, list] of Object.entries(obj)) {
    if (!REPO_RE.test(repo) || !Array.isArray(list)) continue;
    const seen = new Set(), kept = [];
    for (const raw of list) {
      const c = cleanCategory(raw);
      if (!c || seen.has(c.name.toLowerCase())) continue;
      seen.add(c.name.toLowerCase()); kept.push(c);
      if (kept.length >= MAX_PER_REPO) break;
    }
    if (kept.length) out[repo] = kept;
  }
  return out;
}

// Case-insensitive repo lookup (folder names on macOS are).
function categoriesFor(map, repo) {
  if (!map || !repo) return [];
  if (map[repo]) return map[repo];
  const k = Object.keys(map).find((r) => r.toLowerCase() === String(repo).toLowerCase());
  return k ? map[k] : [];
}

const inFolder = (file, dir) => file === dir || file.startsWith(dir + "/");
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// cats: one repo's categories. files: paths changed on the branch.
// Returns { name, by: "folder" | "branch", files? } or null.
function matchCategory(cats, { branch = "", files = [] } = {}) {
  if (!Array.isArray(cats) || !cats.length) return null;
  let best = null;
  for (const c of cats) {
    if (!c.paths.length) continue;
    const n = files.reduce((s, f) => s + (c.paths.some((p) => inFolder(f, p)) ? 1 : 0), 0);
    if (n > 0 && (!best || n > best.files)) best = { name: c.name, by: "folder", files: n }; // ties: first in config
  }
  if (best) return best;
  const b = String(branch || "").toLowerCase();
  if (!b) return null;
  for (const c of cats) {
    if (c.keywords.some((k) => new RegExp(`(^|[/_.\\-])${escRe(k)}`).test(b))) return { name: c.name, by: "branch" };
  }
  return null;
}

module.exports = { cleanRepoCategories, cleanCategory, cleanPath, categoriesFor, matchCategory, NAME_RE };
