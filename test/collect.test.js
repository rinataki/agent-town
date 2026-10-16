"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { collect, resolveRepos, parseWorktrees, encodePath, statusOf } = require("../lib/collect");
const { demoData } = require("../lib/demo");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe" });

function tempRepo() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agent-town-")));
  const repo = path.join(dir, "toy-repo");
  fs.mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "--allow-empty", "-m", "init");
  return { dir, repo };
}

test("parseWorktrees reads porcelain output", () => {
  const out = parseWorktrees("worktree /a\nHEAD 1\nbranch refs/heads/main\n\nworktree /b\nHEAD 2\ndetached\n\nworktree /c\nbare\n");
  assert.deepStrictEqual(out.map((w) => [w.path, w.branch || null, !!w.detached, !!w.bare]), [["/a", "main", false, false], ["/b", null, true, false], ["/c", null, false, true]]);
});

test("encodePath matches Claude Code's project folder naming", () => {
  assert.strictEqual(encodePath("/Users/me/code/my.app"), "-Users-me-code-my-app");
});

test("statusOf priorities", () => {
  const now = Date.now(), recent = new Date(now).toISOString(), old = new Date(now - 5 * 864e5).toISOString();
  assert.strictEqual(statusOf({ working: true, prState: "MERGED", last: recent }, now), "working");
  assert.strictEqual(statusOf({ prState: "OPEN", last: old }, now), "review");
  assert.strictEqual(statusOf({ prState: "MERGED", last: old }, now), "shipped");
  assert.strictEqual(statusOf({ last: recent }, now), "idle");
  assert.strictEqual(statusOf({ last: old }, now), "snoozing");
});

test("collect lists worktrees and notices new and removed ones", async () => {
  const { dir, repo } = tempRepo();
  try {
    const roots = await resolveRepos([dir]); // parent folder: scans one level down
    assert.deepStrictEqual(roots, [repo]);
    let d = await collect(roots);
    assert.deepStrictEqual(d.agents.map((a) => a.title), ["main"]);

    const wt = path.join(dir, "wt-feature");
    git(repo, "worktree", "add", "-q", "-b", "feat/hello", wt);
    d = await collect(roots);
    assert.deepStrictEqual(d.agents.map((a) => a.title).sort(), ["feat/hello", "main"]);
    assert.ok(d.agents.every((a) => a.repo === "toy-repo" && a.status && a.id));

    git(repo, "worktree", "remove", wt);
    d = await collect(roots);
    assert.deepStrictEqual(d.agents.map((a) => a.title), ["main"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("collect marks a worktree working when its Claude transcript just changed", async () => {
  const { dir, repo } = tempRepo();
  const claude = path.join(dir, "claude-home");
  const proj = path.join(claude, "projects", encodePath(repo));
  fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(path.join(proj, "session.jsonl"), "{}\n");
  const prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = claude;
  try {
    const d = await collect([repo]);
    assert.strictEqual(d.agents[0].status, "working");
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("demo data has stable ids and every status", () => {
  const d = demoData();
  assert.strictEqual(new Set(d.agents.map((a) => a.id)).size, d.agents.length);
  assert.ok(d.demo);
  for (const s of ["review", "shipped", "idle", "snoozing"]) assert.ok(d.agents.some((a) => a.status === s), s);
});
