"use strict";
// Keeping Agent Town up to date, however it was installed:
//   git     a clone (you, contributors)    -> compare with the default branch, fast-forward
//   npm     `npm i -g agent-town`          -> compare with the npm registry, `npm i -g`
//   npx     the npx cache                  -> newer version on npm; next `npx agent-town@latest` gets it
//   plugin  the Claude Code plugin's copy  -> `claude plugin update`
// A check runs at most once a day, sends no ID and nothing about you, and is
// off with `agent-town config set checkUpdates off`.

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const https = require("node:https");
const path = require("node:path");
const H = require("./home");

const ROOT = path.join(__dirname, "..");
const DAY = 24 * 3600e3;

const readPkg = (root = ROOT) => { try { return JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")); } catch { return { name: "agent-town", version: "0.0.0" }; } };

// "1.10.0" > "1.9.3"; pre-release tags sort before the release.
function newer(a, b) {
  const p = (v) => { const [core, pre] = String(v || "0").replace(/^v/, "").split("-"); return { n: core.split(".").map((x) => parseInt(x, 10) || 0), pre: pre || null }; };
  const A = p(a), B = p(b);
  for (let i = 0; i < 3; i++) if ((A.n[i] || 0) !== (B.n[i] || 0)) return (A.n[i] || 0) > (B.n[i] || 0);
  if (A.pre && !B.pre) return false;
  if (!A.pre && B.pre) return true;
  return String(A.pre || "") > String(B.pre || "");
}

function installKind(root = ROOT) {
  const p = root.split(path.sep).join("/");
  if (/\/_npx\//.test(p)) return "npx";
  if (/\/\.claude\/plugins\//.test(p)) return "plugin";
  if (fs.existsSync(path.join(root, ".git"))) return "git";
  if (/\/node_modules\//.test(p)) return "npm";
  return "other";
}

// Never let git stop and ask for a password in the background.
const GIT_ENV = () => ({ ...process.env, GIT_TERMINAL_PROMPT: "0", ...(process.env.GIT_SSH_COMMAND ? {} : { GIT_SSH_COMMAND: "ssh -o BatchMode=yes" }), LC_ALL: "C" });
function run(cmd, args, { cwd = ROOT, timeout = 20000, env } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, timeout, env: env || process.env, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      if (err) { err.stderr = String(stderr || "").trim(); reject(err); } else resolve(String(stdout).trim());
    });
  });
}
const git = (root, args, o = {}) => run("git", ["-C", root, ...args], { env: GIT_ENV(), ...o });

async function defaultBranch(root) {
  try { return (await git(root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])).replace(/^origin\//, ""); } catch {}
  for (const b of ["main", "master"]) { try { await git(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${b}`]); return b; } catch {} }
  return "main";
}

async function checkGit(root) {
  const branch = await git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "HEAD");
  const def = await defaultBranch(root);
  await git(root, ["fetch", "--quiet", "origin", def], { timeout: 30000 });
  const up = `origin/${def}`;
  const [behind, ahead] = (await git(root, ["rev-list", "--left-right", "--count", `${up}...HEAD`])).split(/\s+/).map(Number);
  const dirty = !!(await git(root, ["status", "--porcelain", "--untracked-files=no"]));
  let latest = readPkg(root).version, summary = null;
  try { latest = JSON.parse(await git(root, ["show", `${up}:package.json`])).version || latest; } catch {}
  if (behind) { try { summary = await git(root, ["log", "-1", "--format=%s", up]); } catch {} }
  const out = { behind, ahead, dirty, branch, defaultBranch: def, latest, summary, available: behind > 0, id: behind ? await git(root, ["rev-parse", "--short", up]) : null };
  if (branch !== def) out.note = `You're on the branch ${branch}. Updates follow ${def}; switch with \`git checkout ${def}\` to get them.`;
  else if (ahead && behind) out.note = `Your copy has ${ahead} commit${ahead > 1 ? "s" : ""} that ${def} doesn't, so it can't fast-forward. Pull it yourself when you're ready.`;
  else if (dirty && behind) out.note = "You have uncommitted changes in Agent Town's folder. Commit or stash them, then update.";
  return out;
}

function registryLatest(name, { timeout = 6000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get(`https://registry.npmjs.org/${name.replace("/", "%2F")}/latest`, { headers: { accept: "application/json", "user-agent": "agent-town" }, timeout }, (res) => {
      let b = ""; res.on("data", (c) => { b += c; if (b.length > 1e6) req.destroy(); });
      res.on("end", () => { if (res.statusCode === 404) return resolve(null); if (res.statusCode !== 200) return reject(new Error(`npm registry said ${res.statusCode}`)); try { resolve(JSON.parse(b).version || null); } catch (e) { reject(e); } });
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
  });
}

// How to update by hand, for installs the button can't update itself.
function howTo(kind, name, def = "main") {
  return { git: `git pull --ff-only origin ${def}`, npm: `npm i -g ${name}@latest`, npx: `npx ${name}@latest`, plugin: "claude plugin update agent-town@agent-town" }[kind] || `npm i -g ${name}@latest`;
}

// Cached status, as last checked. Cheap: no network.
function status(root = ROOT) {
  const cfg = H.loadConfig(), pkg = readPkg(root), kind = installKind(root);
  const s = (H.loadState().update) || {};
  const sameInstall = s.kind === kind && s.current === pkg.version;
  const base = { current: pkg.version, kind, enabled: cfg.checkUpdates !== false, canApply: kind === "git" || kind === "npm", checkedAt: s.checkedAt || null };
  if (!sameInstall) return { ...base, available: false };
  const available = !!s.available && !(kind === "git" && s.note && s.branch !== s.defaultBranch);
  return { ...base, ...s, ...base, available, how: howTo(kind, pkg.name, s.defaultBranch) };
}

// Ask whoever publishes Agent Town if there's something newer. `force` skips
// the once-a-day limit (the menu item and `agent-town update --check`).
async function check({ force = false, root = ROOT, latestFrom = registryLatest } = {}) {
  const cfg = H.loadConfig(), pkg = readPkg(root), kind = installKind(root);
  if (!force && cfg.checkUpdates === false) return status(root);
  const prev = H.loadState().update || {};
  if (!force && prev.kind === kind && prev.current === pkg.version && prev.checkedAt && Date.now() - Date.parse(prev.checkedAt) < DAY) return status(root);
  let r;
  try {
    if (kind === "git") r = await checkGit(root);
    else { const latest = await latestFrom(pkg.name); r = latest ? { latest, available: newer(latest, pkg.version), id: latest } : { latest: null, available: false, note: `${pkg.name} isn't on npm yet.` }; }
    r.error = null;
  } catch (e) {
    r = { ...prev, available: !!prev.available && prev.current === pkg.version, error: friendly(e) };
  }
  H.saveState({ update: { ...r, kind, current: pkg.version, checkedAt: new Date().toISOString() } });
  return status(root);
}

function friendly(e) {
  const m = String((e && (e.stderr || e.message)) || e);
  if (/could not read Username|Authentication failed|Permission denied|terminal prompts disabled|BatchMode/i.test(m)) return "Couldn't sign in to GitHub to check. A `git pull` in a terminal will ask for your login once.";
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|timed out|ETIMEDOUT|network/i.test(m)) return "Couldn't reach the internet to check for updates.";
  return m.split("\n")[0].slice(0, 200);
}

// Install the update. Resolves { ok, from, to } or { ok:false, error }.
// The caller restarts the town afterwards.
async function apply({ root = ROOT } = {}) {
  const kind = installKind(root), pkg = readPkg(root), from = pkg.version;
  try {
    if (kind === "git") {
      const s = await checkGit(root);
      if (s.branch !== s.defaultBranch) return { ok: false, error: s.note };
      if (s.dirty) return { ok: false, error: "You have uncommitted changes in Agent Town's folder, so it didn't update. Commit or stash them, then try again." };
      if (s.ahead && s.behind) return { ok: false, error: s.note };
      if (!s.behind) { H.saveState({ update: { ...s, kind, current: from, checkedAt: new Date().toISOString(), error: null } }); return { ok: true, from, to: from, already: true }; }
      await git(root, ["merge", "--ff-only", `origin/${s.defaultBranch}`], { timeout: 30000 });
    } else if (kind === "npm") {
      await run(process.platform === "win32" ? "npm.cmd" : "npm", ["i", "-g", `${pkg.name}@latest`], { timeout: 180000, cwd: require("node:os").homedir() });
    } else return { ok: false, error: `This copy can't update itself. Run: ${howTo(kind, pkg.name)}` };
  } catch (e) { return { ok: false, error: friendly(e) }; }
  const to = readPkg(kind === "npm" ? globalRoot(pkg.name) || root : root).version;
  H.saveState({ update: { kind, current: to, available: false, checkedAt: new Date().toISOString(), error: null, justUpdated: { from, to, at: new Date().toISOString() } } });
  return { ok: true, from, to };
}

// Which code is on disk: the commit for a clone (read straight from .git, no
// git process), the version otherwise. Changes after an update or a git pull.
function codeStamp(root = ROOT) {
  try {
    const g = path.join(root, ".git"), head = fs.readFileSync(path.join(g, "HEAD"), "utf8").trim();
    if (!head.startsWith("ref: ")) return head;
    const ref = head.slice(5);
    try { return fs.readFileSync(path.join(g, ref), "utf8").trim(); } catch {}
    const line = fs.readFileSync(path.join(g, "packed-refs"), "utf8").split("\n").find((l) => l.endsWith(" " + ref));
    if (line) return line.split(" ")[0];
  } catch {}
  return readPkg(root).version;
}

function globalRoot(name) {
  try { const r = require("node:child_process").execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["root", "-g"], { encoding: "utf8", timeout: 15000 }).trim(); const p = path.join(r, name); return fs.existsSync(path.join(p, "package.json")) ? p : null; } catch { return null; }
}

module.exports = { newer, installKind, status, check, apply, howTo, globalRoot, readPkg, codeStamp, ROOT };
