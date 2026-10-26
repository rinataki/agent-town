"use strict";
// Obviously fake sample data for screenshots and trying things out.
// Times are relative to "now" and a few citizens change status over time,
// so the page looks alive while you poke at it.

const { statusOf } = require("./collect");
const { matchCategory } = require("./categories");

const REPOS = {
  "pixel-bakery": ["feat/sourdough-timer", "fix/croissant-overflow", "chore/bump-oven-deps", "feat/gluten-free-mode", "refactor/dough-state", "docs/recipe-api", "feat/bagel-hole-detector", "design/pastry-case", "marketing/launch-post"],
  "moonbase-api": ["feat/oxygen-quota", "fix/crater-pagination", "feat/rover-webhooks", "perf/lunar-cache"],
  "kite-mobile": ["feat/wind-forecast", "fix/string-tangle", "feat/dark-sky-theme"],
  "garden-cli": ["feat/compost-command", "fix/seed-parser"],
  "rocket-docs": ["docs/launch-checklist", "fix/broken-orbit-links", "feat/search-the-stars"],
  "sandbox": ["try/hello-world", "spike/teapot-renderer"],
};
// pixel-bakery plays a monorepo with two product areas (matched by branch name here).
const DEMO_CATEGORIES = {
  "pixel-bakery": [
    { name: "Breads", paths: ["apps/breads"], keywords: ["sourdough", "dough", "bagel", "gluten"] },
    { name: "Storefront", paths: ["apps/storefront"], keywords: ["croissant", "pastry", "launch"] },
  ],
};
const PR_STATES = ["MERGED", "OPEN", null, "MERGED", null, "OPEN", null, null];

function hash(s) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; }

function demoData() {
  const now = Date.now();
  const tick = Math.floor(now / 30000); // reshuffle "working" every 30s
  const minute = Math.floor(now / 60000);
  const agents = [];
  let n = 0;
  for (const [repo, branches] of Object.entries(REPOS)) {
    branches.forEach((branch, i) => {
      // One worktree comes and goes each minute to show live add/remove.
      if (repo === "pixel-bakery" && branch === "feat/bagel-hole-detector" && minute % 2) return;
      const r = hash(repo + branch);
      const ageH = r < 0.2 ? r * 2 : r < 0.75 ? 1 + r * 48 : 80 + r * 200;
      const prState = PR_STATES[(n++ + i) % PR_STATES.length];
      const working = hash(branch + tick) < 0.22;
      const a = {
        id: `demo-${repo}-${i}`,
        title: branch,
        repo,
        branch,
        path: `~/code/${repo}/.worktrees/${branch.split("/").pop()}`,
        pr: prState ? 100 + Math.floor(r * 900) : null,
        prState,
        prUrl: null,
        last: new Date(now - (working ? 20e3 : ageH * 3600e3)).toISOString(),
        claudeLast: null,
        working,
      };
      if (DEMO_CATEGORIES[repo]) { const m = matchCategory(DEMO_CATEGORIES[repo], { branch }); a.category = m ? m.name : null; a.categoryBy = m ? m.by : null; }
      a.status = statusOf(a, now);
      agents.push(a);
    });
  }
  return { generatedAt: new Date(now).toISOString(), demo: true, gh: false, agents };
}

function demoTodos() {
  const day = 864e5, d = (n) => new Date(Date.now() + n * day).toISOString().slice(0, 10);
  return [
    { id: "demo-t1", title: "Ship the sourdough timer", area: "pixel-bakery/Breads", due: d(2), done: false, source: "demo" },
    { id: "demo-t2", title: "Fix crater pagination bug", area: "moonbase-api", due: d(-1), done: false, source: "demo" },
    { id: "demo-t3", title: "Write the launch checklist", area: "rocket-docs", due: null, done: false, source: "demo" },
    { id: "demo-t4", title: "Wind forecast design review", area: "kite-mobile", due: d(-3), done: false, source: "demo" },
    { id: "demo-t7", title: "Book dentist appointment", area: "Health", due: d(0), done: false, source: "demo" },
    { id: "demo-t8", title: "Call the landlord about the heater", area: "Home", due: null, done: false, source: "demo" },
    { id: "demo-t9", title: "Water the plants", area: "Home", due: null, done: false, source: "demo" },
    { id: "demo-t10", title: "Reply to Sam", area: null, due: null, done: false, source: "demo" },
    { id: "demo-t11", title: "Renew library card", area: "Admin", due: null, done: true, doneAt: new Date(Date.now() - 2 * day).toISOString(), source: "demo" },
    { id: "demo-t5", title: "Compost command docs", area: "garden-cli", due: null, done: true, doneAt: new Date(Date.now() - day).toISOString(), source: "demo" },
    { id: "demo-t6", title: "Gluten free mode QA", area: "pixel-bakery", due: d(5), done: true, doneAt: new Date().toISOString(), source: "demo" },
  ];
}

function demoLinks() {
  const now = Date.now(), ago = (h) => new Date(now - h * 3600e3).toISOString();
  const L = (i, url, title, neighborhood, note, h) => ({ id: "demo-l" + i, url, title, note, neighborhood, savedAt: ago(h), archived: false });
  const out = [
    L(1, "https://example.com/sourdough-science", "The science of sourdough starters", "pixel-bakery", "for the timer copy", 2),
    L(2, "https://example.com/oven-curves", "Oven temperature curves", "pixel-bakery", null, 30),
    L(3, "https://example.org/pagination-guide", "Cursor pagination, explained", "moonbase-api", "use for the crater bug", 5),
    L(4, "https://example.org/wind", "Reading wind maps", "kite-mobile", null, 50),
    L(5, "https://example.net/rss", "Some blog post I'll read later", "general", "weekend reading", 8),
    L(6, "https://example.net/talk", "A conference talk on tiny tools", "general", null, 70),
  ];
  for (let i = 0; i < 18; i++) out.push(L(10 + i, `https://example.com/tab-${i + 1}`, `Tab I opened and forgot #${i + 1}`, "general", null, 100 + i * 7));
  return out;
}

module.exports = { demoData, demoTodos, demoLinks, DEMO_CATEGORIES };
