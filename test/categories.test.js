"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const C = require("../lib/categories");
const { collect } = require("../lib/collect");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: "pipe" });
const commit = (cwd, msg) => git(cwd, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-q", "-m", msg);
const write = (dir, rel, text = "x\n") => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };

const CATS = C.cleanRepoCategories({ mono: [
  { name: "Billing", paths: ["packages/billing", "apps/billing-ui"], keywords: ["billing", "invoice"] },
  { name: "Auth", paths: ["packages/auth"], keywords: ["auth", "login"] },
] }).mono;

test("cleanRepoCategories keeps valid entries and drops junk", () => {
  const out = C.cleanRepoCategories({
    "tempohq-node": [
      { name: "Billing", paths: ["./packages/billing/", "/apps//billing-ui", "../escape", "", 7], keywords: ["Billing", "bad word", "billing"] },
      { name: "billing", paths: ["dupe"] }, // same name, different case: dropped
      { name: "Has/Slash", paths: ["x"] },
      { name: "Has space" },
      null,
    ],
    "bad/repo": [{ name: "X" }],
    empty: [],
    notalist: { name: "X" },
  });
  assert.deepStrictEqual(out, { "tempohq-node": [{ name: "Billing", paths: ["packages/billing", "apps/billing-ui"], keywords: ["billing"] }] });
  assert.deepStrictEqual(C.cleanRepoCategories(null), {});
  assert.deepStrictEqual(C.cleanRepoCategories([1, 2]), {});
});

test("matchCategory: folders win, most files wins, ties go to config order", () => {
  assert.deepStrictEqual(C.matchCategory(CATS, { branch: "feat/x", files: ["packages/billing/a.ts", "README.md"] }), { name: "Billing", by: "folder", files: 1 });
  assert.strictEqual(C.matchCategory(CATS, { branch: "feat/x", files: ["packages/auth/a", "packages/auth/b", "packages/billing/c"] }).name, "Auth");
  assert.strictEqual(C.matchCategory(CATS, { branch: "feat/x", files: ["packages/auth/a", "apps/billing-ui/b"] }).name, "Billing"); // tie
  // A branch named for one area but changing another's folder: the folder wins.
  assert.strictEqual(C.matchCategory(CATS, { branch: "feat/billing-login", files: ["packages/auth/x"] }).name, "Auth");
  // Folder prefix must be a whole folder: packages/billing-old is not packages/billing.
  assert.strictEqual(C.matchCategory(CATS, { branch: "feat/x", files: ["packages/billing-old/a"] }), null);
  assert.strictEqual(C.matchCategory(CATS, { branch: "feat/x", files: ["packages/billing"] }).name, "Billing"); // the folder itself (e.g. a submodule)
});

test("matchCategory: branch keywords at the start of a word, when no folder matches", () => {
  const m = (branch, files = []) => (C.matchCategory(CATS, { branch, files }) || {}).name || null;
  assert.strictEqual(m("feat/billing-retry"), "Billing");
  assert.strictEqual(m("fix/Invoice_totals"), "Billing");
  assert.strictEqual(m("billing"), "Billing");
  assert.strictEqual(m("feat/billingretry"), "Billing"); // start of a word is enough
  assert.strictEqual(m("feat/sso-login"), "Auth");
  assert.strictEqual(m("feat/reauthorize"), null); // "auth" mid-word doesn't count
  assert.strictEqual(m("main"), null);
  assert.strictEqual(m(""), null);
  assert.strictEqual(m("feat/billing", ["docs/readme.md"]), "Billing"); // unrelated files: keyword still applies
  assert.strictEqual(C.matchCategory(CATS, { branch: "feat/billing" }).by, "branch");
  assert.strictEqual(C.matchCategory([], { branch: "feat/billing" }), null);
  // Keywords with regex characters are literal.
  assert.strictEqual(C.matchCategory(C.cleanRepoCategories({ r: [{ name: "V2", keywords: ["v2.0"] }] }).r, { branch: "feat/v2x0" }), null);
});

test("categoriesFor is case-insensitive on the repo name", () => {
  const map = { "TempoHQ-Node": CATS };
  assert.strictEqual(C.categoriesFor(map, "tempohq-node"), CATS);
  assert.deepStrictEqual(C.categoriesFor(map, "other"), []);
  assert.deepStrictEqual(C.categoriesFor(undefined, "x"), []);
});

test("collect tags worktrees in a monorepo by the folders they change", async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agent-town-cat-")));
  const repo = path.join(dir, "mono");
  try {
    fs.mkdirSync(repo);
    git(repo, "init", "-q", "-b", "main");
    write(repo, "packages/billing/index.js"); write(repo, "packages/auth/index.js"); write(repo, "README.md");
    git(repo, "add", "-A"); commit(repo, "init");
    const wt = (name, branch) => { const p = path.join(dir, name); git(repo, "worktree", "add", "-q", "-b", branch, p); return p; };

    const a = wt("wt-a", "feat/retry-logic"); // committed change under billing, neutral name
    write(a, "packages/billing/retry.js"); git(a, "add", "-A"); commit(a, "retry");
    const b = wt("wt-b", "fix/session-bug"); // uncommitted change under auth
    write(b, "packages/auth/index.js", "changed\n");
    const c = wt("wt-c", "feat/invoice-pdf"); // no changes yet: falls back to branch keyword
    const d = wt("wt-d", "chore/readme"); // touches neither area
    write(d, "README.md", "new\n"); git(d, "add", "-A"); commit(d, "readme");

    const categories = { mono: CATS };
    let res = await collect([repo], { gh: false, claude: false, categories });
    const by = Object.fromEntries(res.agents.map((x) => [x.branch, [x.category, x.categoryBy]]));
    assert.deepStrictEqual(by, {
      main: [null, null],
      "feat/retry-logic": ["Billing", "folder"],
      "fix/session-bug": ["Auth", "folder"],
      "feat/invoice-pdf": ["Billing", "branch"],
      "chore/readme": [null, null],
    });

    // Work moves into another area: the badge follows on the next refresh.
    write(c, "packages/auth/a.js"); write(c, "packages/auth/b.js"); git(c, "add", "-A"); commit(c, "auth work");
    res = await collect([repo], { gh: false, claude: false, categories });
    assert.deepStrictEqual(res.agents.filter((x) => x.branch === "feat/invoice-pdf").map((x) => [x.category, x.categoryBy]), [["Auth", "folder"]]);

    // main moving ahead doesn't pull its changes into the branches.
    git(repo, "checkout", "-q", "main"); write(repo, "packages/billing/main-only.js"); git(repo, "add", "-A"); commit(repo, "main work");
    res = await collect([repo], { gh: false, claude: false, categories });
    assert.strictEqual(res.agents.find((x) => x.branch === "chore/readme").category, null);

    // Repos without categories don't get the field at all (and skip the git diffs).
    res = await collect([repo], { gh: false, claude: false });
    assert.ok(res.agents.every((x) => !("category" in x)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("config keeps repoCategories and categoryFloorMin clean", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agent-town-home-"));
  const prev = process.env.AGENT_TOWN_HOME;
  process.env.AGENT_TOWN_HOME = home;
  try {
    delete require.cache[require.resolve("../lib/home")];
    const H = require("../lib/home");
    let cfg = H.loadConfig();
    assert.deepStrictEqual(cfg.repoCategories, {});
    assert.strictEqual(cfg.categoryFloorMin, 3);
    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ repoCategories: { "tempohq-node": [{ name: "Billing", paths: ["packages/billing/"] }, { name: "no good" }] }, categoryFloorMin: "abc" }));
    cfg = H.loadConfig();
    assert.deepStrictEqual(cfg.repoCategories, { "tempohq-node": [{ name: "Billing", paths: ["packages/billing"], keywords: [] }] });
    assert.strictEqual(cfg.categoryFloorMin, 3);
    // A repo-category todo tag round-trips through TODO.md.
    const t = H.addTodo({ title: "Retry failed invoices", area: "tempohq-node/Billing" }, cfg);
    assert.strictEqual(t.area, "tempohq-node/Billing");
    assert.deepStrictEqual(H.loadTodos(cfg).map((x) => x.area), ["tempohq-node/Billing"]);
  } finally {
    if (prev === undefined) delete process.env.AGENT_TOWN_HOME; else process.env.AGENT_TOWN_HOME = prev;
    delete require.cache[require.resolve("../lib/home")];
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("CLI: category add / list / remove", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agent-town-cli-"));
  const bin = path.join(__dirname, "..", "bin", "agent-town.js");
  const env = { ...process.env, AGENT_TOWN_HOME: home };
  const cli = (...args) => { try { return { ok: true, out: execFileSync(process.execPath, [bin, ...args], { env, stdio: "pipe" }).toString() }; } catch (e) { return { ok: false, out: String(e.stderr) }; } };
  const saved = () => JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8"));
  try {
    assert.ok(cli("category").out.includes("No repo categories yet"));
    assert.ok(cli("category", "add", "tempohq-node", "Billing", "--path", "./packages/billing/").ok);
    assert.deepStrictEqual(saved().repoCategories, { "tempohq-node": [{ name: "Billing", paths: ["packages/billing"], keywords: ["billing"] }] });
    // Adding again with the same name (any case) updates it in place.
    assert.ok(cli("category", "add", "tempohq-node", "billing", "--path", "apps/billing", "--keyword", "invoice").ok);
    assert.deepStrictEqual(saved().repoCategories["tempohq-node"], [{ name: "billing", paths: ["apps/billing"], keywords: ["invoice"] }]);
    assert.ok(cli("category").out.includes("folders: apps/billing"));
    for (const bad of [["add", "tempohq-node", "Two words"], ["add", "tempohq-node", "X", "--path", "../up"], ["add", "tempohq-node", "X", "--path"], ["add", "tempohq-node", "X", "--keyword", "a b"], ["add", "a/b", "X"], ["add", "tempohq-node", "X", "--nope", "1"], ["remove", "tempohq-node", "Missing"], ["add", "tempohq-node"]]) {
      const r = cli("category", ...bad);
      assert.strictEqual(r.ok, false, bad.join(" "));
    }
    assert.ok(cli("category", "remove", "tempohq-node", "BILLING").ok);
    assert.deepStrictEqual(saved().repoCategories, {});
    assert.strictEqual(cli("config", "set", "categoryFloorMin", "0").ok, false);
    assert.ok(cli("config", "set", "categoryFloorMin", "2").ok);
    assert.strictEqual(saved().categoryFloorMin, 2);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
