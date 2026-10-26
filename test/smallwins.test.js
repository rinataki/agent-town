"use strict";
// Small wins: personal categories and the completion ledger behind the grass.
const test = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agent-town-wins-")));
process.env.AGENT_TOWN_HOME = path.join(tmp, "data");
process.env.CLAUDE_CONFIG_DIR = path.join(tmp, "claude");
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const H = require("../lib/home");
const { Town } = require("../lib/town");

const reset = () => fs.rmSync(path.join(tmp, "data"), { recursive: true, force: true });
const ledger = () => (H.loadCompletions() || { entries: [] }).entries;

test("categories: defaults, cleaning, and config round trip", () => {
  reset();
  assert.deepStrictEqual(H.loadConfig().categories, ["Home", "Health", "Admin", "Learning", "Social"]);
  assert.deepStrictEqual(H.cleanCategories(["Garden", "garden", "two words", "Personal", "", 3, "Fitness/Run"]), ["Garden", "Fitness/Run"]);
  assert.deepStrictEqual(H.cleanCategories(Array.from({ length: 20 }, (_, i) => "c" + i)).length, 12);
  H.saveConfig({ categories: ["Chores", "bad name"] });
  assert.deepStrictEqual(H.loadConfig().categories, ["Chores"]);
  H.saveConfig({ categories: "not a list" });
  assert.deepStrictEqual(H.loadConfig().categories, ["Home", "Health", "Admin", "Learning", "Social"]);
});

test("a category todo is just an @tag in TODO.md", () => {
  reset();
  const t = H.addTodo({ title: "Water the plants", area: "Home" });
  assert.strictEqual(t.area, "Home");
  assert.match(fs.readFileSync(H.mdPath(H.loadConfig()), "utf8"), /- \[ \] Water the plants @Home/);
});

test("ledger: finishing adds one entry, syncing again adds nothing", () => {
  reset();
  const t = H.addTodo({ title: "Buy stamps", area: "Admin" });
  let s = H.syncCompletions(H.loadTodos());
  assert.strictEqual(s.total, 0);
  assert.deepStrictEqual(H.loadCompletions(), { v: 1, entries: [] }, "the first sync starts an empty ledger");
  H.setTodoDone(t.id, true);
  s = H.syncCompletions(H.loadTodos());
  assert.deepStrictEqual(s, { total: 1, byArea: { admin: 1 } });
  for (let i = 0; i < 3; i++) s = H.syncCompletions(H.loadTodos());
  assert.strictEqual(s.total, 1);
  assert.strictEqual(ledger().length, 1);
  const e = ledger()[0];
  assert.deepStrictEqual([e.todoId, e.title, e.area, e.source, !!e.backfilled], [t.id, "Buy stamps", "Admin", "TODO.md", false]);
  assert.ok(!Number.isNaN(Date.parse(e.at)));
});

test("ledger: reopening removes the grass but keeps the record; finishing again counts once", () => {
  reset();
  const t = H.addTodo({ title: "Call mom", area: "Social" });
  H.syncCompletions(H.loadTodos());
  H.setTodoDone(t.id, true);
  assert.strictEqual(H.syncCompletions(H.loadTodos()).total, 1);
  H.setTodoDone(t.id, false);
  assert.strictEqual(H.syncCompletions(H.loadTodos()).total, 0);
  assert.strictEqual(ledger().length, 1);
  assert.ok(ledger()[0].undoneAt, "the reversal is recorded");
  H.setTodoDone(t.id, true);
  const s = H.syncCompletions(H.loadTodos());
  assert.strictEqual(s.total, 1, "toggling can't farm extra grass");
  assert.strictEqual(ledger().length, 2);
});

test("ledger: a box ticked in an editor counts the same way", () => {
  reset();
  H.addTodo({ title: "Floss", area: "Health" });
  H.syncCompletions(H.loadTodos());
  const p = H.mdPath(H.loadConfig());
  fs.writeFileSync(p, fs.readFileSync(p, "utf8").replace("- [ ] Floss", "- [x] Floss"));
  assert.deepStrictEqual(H.syncCompletions(H.loadTodos()).byArea, { health: 1 });
});

test("ledger: done todos that leave the list keep their record and grass", () => {
  reset();
  H.writeJson("todos.json", [{ id: "n1", title: "Imported and done", area: null, done: true, doneAt: "2026-10-01T10:00:00.000Z", source: "notion" }]);
  H.syncCompletions(H.loadTodos());
  H.writeJson("todos.json", []); // e.g. `agent-town todos import` replaced the list
  const s = H.syncCompletions(H.loadTodos());
  assert.deepStrictEqual(s, { total: 1, byArea: { "": 1 } });
  assert.strictEqual(ledger()[0].at, "2026-10-01T10:00:00.000Z", "uses the todo's own finish time when it has one");
});

test("ledger: the first run backfills todos that were already done", () => {
  reset();
  fs.mkdirSync(path.join(tmp, "data"), { recursive: true });
  fs.writeFileSync(H.mdPath(H.loadConfig()), "- [x] Old win @Home\n- [x] Old repo win @my-app\n- [ ] Still open\n");
  const s = H.syncCompletions(H.loadTodos());
  assert.deepStrictEqual(s, { total: 2, byArea: { home: 2 - 1, "my-app": 1 } });
  assert.ok(ledger().every((e) => e.backfilled));
  H.addTodo({ title: "New one", area: "Home" });
  const t = H.loadTodos().find((x) => x.title === "New one");
  H.setTodoDone(t.id, true);
  H.syncCompletions(H.loadTodos());
  assert.strictEqual(ledger().find((e) => e.title === "New one").backfilled, undefined, "only the first run backfills");
});

test("ledger: a corrupt file is treated as empty, not a crash", () => {
  reset();
  fs.mkdirSync(path.join(tmp, "data"), { recursive: true });
  fs.writeFileSync(H.file("completions.json"), "{not json");
  H.addTodo({ title: "Recover", area: "Home" });
  const t = H.loadTodos()[0];
  H.setTodoDone(t.id, true);
  assert.strictEqual(H.syncCompletions(H.loadTodos()).total, 1);
});

test("town data carries categories and small wins; demo never touches the real ledger", async () => {
  reset();
  const t = H.addTodo({ title: "Laundry", area: "Home" });
  H.setTodoDone(t.id, true);
  const town = new Town({ dirs: [path.join(tmp, "no-repos-here")], cwd: tmp });
  const d = await town.data();
  assert.deepStrictEqual(d.config.categories, ["Home", "Health", "Admin", "Learning", "Social"]);
  assert.deepStrictEqual(d.smallWins, { total: 1, byArea: { home: 1 } });

  reset();
  const demo = await new Town({ demo: true }).data();
  assert.ok(demo.smallWins.total > 0);
  assert.ok(demo.todos.some((x) => x.area === "Home"));
  assert.strictEqual(H.loadCompletions(), null, "demo mode writes no ledger");
});

test("CLI: config set categories validates names", () => {
  reset();
  const cli = path.join(__dirname, "..", "bin", "agent-town.js");
  execFileSync(process.execPath, [cli, "config", "set", "categories", "Home, Garden ,Pets"], { env: process.env });
  assert.deepStrictEqual(H.loadConfig().categories, ["Home", "Garden", "Pets"]);
  assert.throws(() => execFileSync(process.execPath, [cli, "config", "set", "categories", "Home,two words"], { env: process.env, stdio: "pipe" }));
  assert.deepStrictEqual(H.loadConfig().categories, ["Home", "Garden", "Pets"], "a bad list changes nothing");
});
