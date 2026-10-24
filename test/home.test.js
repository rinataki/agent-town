"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

// Every test runs against a throwaway data folder, never ~/.agent-town.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agent-town-home-")));
process.env.AGENT_TOWN_HOME = path.join(tmp, "data");
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, "claude");
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const H = require("../lib/home");
const { decodeProjectDir } = require("../lib/discover");
const { encodePath } = require("../lib/collect");
const { Town } = require("../lib/town");
const { createServer, listen } = require("../lib/server");

test("markdown todos: tags, due dates, links", () => {
  const [a, b] = H.parseMarkdown("# notes\n- [ ] Ship it @my-app due:2026-11-01 https://example.com/x\n* [x] Done thing\nnot a todo\n");
  assert.deepStrictEqual([a.title, a.area, a.due, a.link, a.done], ["Ship it", "my-app", "2026-11-01", "https://example.com/x", false]);
  assert.deepStrictEqual([b.title, b.done], ["Done thing", true]);
});

test("typed todos are appended, merged with todos.json, and can be checked off", () => {
  H.writeJson("todos.json", [{ id: "j1", title: "From a connector", area: "web", done: false, source: "notion" }]);
  const t = H.addTodo({ title: "Typed in the page", area: "api", due: "2026-12-01" });
  assert.ok(t);
  let all = H.loadTodos();
  assert.deepStrictEqual(all.map((x) => x.title).sort(), ["From a connector", "Typed in the page"]);
  assert.ok(H.setTodoDone(t.id, true));
  assert.ok(H.setTodoDone("j1", true));
  all = H.loadTodos();
  assert.ok(all.every((x) => x.done));
  assert.match(fs.readFileSync(H.mdPath(H.loadConfig()), "utf8"), /- \[x\] Typed in the page @api due:2026-12-01/);
  assert.ok(H.readJson("todos.json")[0].doneAt);
});

test("config merges defaults and saves patches", () => {
  H.saveConfig({ city: "tokyo", sources: { gh: false } });
  const c = H.loadConfig();
  assert.strictEqual(c.city, "tokyo");
  assert.strictEqual(c.sources.gh, false);
  assert.strictEqual(c.sources.claude, true);
});

test("decodeProjectDir rebuilds lossy Claude Code folder names", { skip: process.platform === "win32" }, () => {
  const p = path.join(tmp, "my.app-name", ".claude", "worktrees", "feat-x");
  fs.mkdirSync(p, { recursive: true });
  fs.mkdirSync(path.join(tmp, "my"), { recursive: true }); // a decoy prefix
  assert.strictEqual(decodeProjectDir(encodePath(p)), p);
  assert.strictEqual(decodeProjectDir(encodePath(path.join(tmp, "missing"))), null);
});

function request(port, method, p, { body, headers = {}, host } = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({ host: "127.0.0.1", port, method, path: p, headers: { ...(host ? { Host: host } : {}), ...(data ? { "Content-Type": "application/json" } : {}), ...headers } }, (res) => {
      let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode, body: b }));
    });
    req.on("error", reject);
    req.end(data);
  });
}

test("server: hooks light up a worktree, writes need the header, foreign hosts are refused", async () => {
  const repo = path.join(tmp, "toy");
  fs.mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "x"], { cwd: repo });
  H.saveConfig({ sources: { gh: false, recentSessions: false } });
  const town = new Town({ dirs: [repo] });
  const server = createServer(town);
  const port = await listen(server, 47900);
  try {
    assert.strictEqual((await request(port, "GET", "/data.json", { host: "evil.example" })).status, 403);
    assert.strictEqual((await request(port, "POST", "/api/hook", { body: { event: "PostToolUse", cwd: repo } })).status, 403);
    const ok = await request(port, "POST", "/api/hook", { body: { event: "PostToolUse", cwd: repo }, headers: { "X-Agent-Town": "1" } });
    assert.strictEqual(JSON.parse(ok.body).ok, true);
    let d = JSON.parse((await request(port, "GET", "/data.json")).body);
    assert.strictEqual(d.agents[0].status, "working");
    assert.strictEqual(d.quests.wake, true);
    await request(port, "POST", "/api/hook", { body: { event: "Notification", cwd: repo }, headers: { "X-Agent-Town": "1" } });
    town.broadcast("refresh");
    d = JSON.parse((await request(port, "GET", "/data.json")).body);
    assert.strictEqual(d.agents[0].status, "waiting");
    const add = await request(port, "POST", "/api/todo/add", { body: { title: "From the page", area: "toy" }, headers: { "X-Agent-Town": "1" } });
    assert.strictEqual(JSON.parse(add.body).ok, true);
  } finally {
    server.close();
  }
});
