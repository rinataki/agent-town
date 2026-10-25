"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Throwaway data folder and repos; never ~/.agent-town, never the network.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agent-town-update-")));
process.env.AGENT_TOWN_HOME = path.join(tmp, "data");
Object.assign(process.env, { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" });
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const H = require("../lib/home");
const U = require("../lib/update");
const sh = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" }).trim();
const reset = () => H.saveState({ update: null });

test("version comparison", () => {
  assert.ok(U.newer("0.3.0", "0.2.9"));
  assert.ok(U.newer("1.10.0", "1.9.3"));
  assert.ok(U.newer("1.0.0", "1.0.0-beta.2"));
  assert.ok(!U.newer("0.2.0", "0.2.0"));
  assert.ok(!U.newer("0.2.0", "0.10.0"));
});

test("install kind from where the code lives", () => {
  const mk = (...p) => { const d = path.join(tmp, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
  assert.strictEqual(U.installKind(mk("npm-cache", "_npx", "abc", "node_modules", "agent-town")), "npx");
  assert.strictEqual(U.installKind(mk("lib", "node_modules", "agent-town")), "npm");
  assert.strictEqual(U.installKind(mk("home", ".claude", "plugins", "cache", "agent-town")), "plugin");
  const clone = mk("clone-kind"); fs.mkdirSync(path.join(clone, ".git"));
  assert.strictEqual(U.installKind(clone), "git");
});

// origin (bare) <- dev pushes; install is the user's clone.
function gitSetup(name) {
  const origin = path.join(tmp, name + "-origin.git"), dev = path.join(tmp, name + "-dev"), install = path.join(tmp, name + "-install");
  execFileSync("git", ["init", "--bare", "-q", "-b", "main", origin]);
  execFileSync("git", ["clone", "-q", origin, dev], { stdio: "pipe" });
  fs.writeFileSync(path.join(dev, "package.json"), JSON.stringify({ name: "agent-town", version: "0.3.0" }));
  sh(dev, "add", "."); sh(dev, "commit", "-qm", "first"); sh(dev, "push", "-q", "origin", "HEAD:main");
  execFileSync("git", ["clone", "-q", origin, install], { stdio: "pipe" });
  const ship = (msg, version) => {
    if (version) fs.writeFileSync(path.join(dev, "package.json"), JSON.stringify({ name: "agent-town", version }));
    else fs.writeFileSync(path.join(dev, "notes.txt"), msg);
    sh(dev, "add", "."); sh(dev, "commit", "-qm", msg); sh(dev, "push", "-q", "origin", "HEAD:main");
  };
  return { origin, dev, install, ship };
}

test("git clone: sees new commits on main and fast-forwards", async () => {
  reset();
  const { install, ship } = gitSetup("ff");
  let s = await U.check({ force: true, root: install });
  assert.strictEqual(s.kind, "git");
  assert.strictEqual(s.available, false);
  const before = U.codeStamp(install);
  ship("Pick buildings in 3D", "0.4.0");
  s = await U.check({ force: true, root: install });
  assert.deepStrictEqual([s.available, s.behind, s.latest, s.summary, s.canApply], [true, 1, "0.4.0", "Pick buildings in 3D", true]);
  const r = await U.apply({ root: install });
  assert.deepStrictEqual([r.ok, r.from, r.to], [true, "0.3.0", "0.4.0"]);
  assert.notStrictEqual(U.codeStamp(install), before, "code stamp changes so a running town knows to restart");
  assert.strictEqual(U.status(install).available, false);
});

test("git clone: never overwrites local changes or other branches", async () => {
  reset();
  const { install, ship } = gitSetup("safe");
  ship("upstream change");
  fs.writeFileSync(path.join(install, "package.json"), JSON.stringify({ name: "agent-town", version: "0.3.0", mine: true }));
  let s = await U.check({ force: true, root: install });
  assert.ok(s.available && /uncommitted/.test(s.note));
  let r = await U.apply({ root: install });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /uncommitted/);
  assert.ok(JSON.parse(fs.readFileSync(path.join(install, "package.json"), "utf8")).mine, "local edit kept");
  sh(install, "checkout", "-q", "--", "package.json");
  sh(install, "checkout", "-qb", "my-experiment");
  s = await U.check({ force: true, root: install });
  assert.strictEqual(s.available, false, "no banner on a feature branch");
  assert.match(s.note, /my-experiment/);
  r = await U.apply({ root: install });
  assert.strictEqual(r.ok, false);
});

test("npm install: asks the registry once a day, respects checkUpdates off", async () => {
  reset();
  const root = path.join(tmp, "global", "lib", "node_modules", "agent-town");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "agent-town", version: "0.3.0" }));
  let calls = 0;
  const latestFrom = async () => { calls++; return "0.5.0"; };
  H.saveConfig({ checkUpdates: false });
  let s = await U.check({ root, latestFrom });
  assert.deepStrictEqual([calls, s.available, s.enabled], [0, false, false], "off means no request at all");
  H.saveConfig({ checkUpdates: true });
  s = await U.check({ root, latestFrom });
  assert.deepStrictEqual([calls, s.available, s.latest, s.kind, s.how], [1, true, "0.5.0", "npm", "npm i -g agent-town@latest"]);
  await U.check({ root, latestFrom });
  assert.strictEqual(calls, 1, "cached for a day");
  await U.check({ root, latestFrom, force: true });
  assert.strictEqual(calls, 2, "the menu item / --check skips the cache");
});

test("npx and unpublished: shows the command, can't apply", async () => {
  reset();
  const root = path.join(tmp, "cache", "_npx", "1", "node_modules", "agent-town");
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "agent-town", version: "0.3.0" }));
  let s = await U.check({ force: true, root, latestFrom: async () => "0.4.0" });
  assert.deepStrictEqual([s.available, s.canApply, s.how], [true, false, "npx agent-town@latest"]);
  assert.strictEqual((await U.apply({ root })).ok, false);
  s = await U.check({ force: true, root, latestFrom: async () => null });
  assert.strictEqual(s.available, false);
  assert.match(s.note, /isn't on npm/);
});
