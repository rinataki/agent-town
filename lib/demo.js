"use strict";
// Obviously fake sample data for screenshots and trying things out.
// Times are relative to "now" and a few citizens change status over time,
// so the page looks alive while you poke at it.

const { statusOf } = require("./collect");

const REPOS = {
  "pixel-bakery": ["feat/sourdough-timer", "fix/croissant-overflow", "chore/bump-oven-deps", "feat/gluten-free-mode", "refactor/dough-state", "docs/recipe-api", "feat/bagel-hole-detector"],
  "moonbase-api": ["feat/oxygen-quota", "fix/crater-pagination", "feat/rover-webhooks", "perf/lunar-cache"],
  "kite-mobile": ["feat/wind-forecast", "fix/string-tangle", "feat/dark-sky-theme"],
  "garden-cli": ["feat/compost-command", "fix/seed-parser"],
  "rocket-docs": ["docs/launch-checklist", "fix/broken-orbit-links", "feat/search-the-stars"],
  "sandbox": ["try/hello-world", "spike/teapot-renderer"],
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
      a.status = statusOf(a, now);
      agents.push(a);
    });
  }
  return { generatedAt: new Date(now).toISOString(), demo: true, gh: false, agents };
}

module.exports = { demoData };
