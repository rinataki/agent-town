#!/usr/bin/env node
"use strict";
// Claude Code hook: tells the local Agent Town server that a session in some
// folder started working, needs you, or stopped. It sends only the event name
// and the working directory, only to 127.0.0.1, and only when you've turned
// live hooks on (`agent-town hooks on` creates ~/.agent-town/hooks-enabled).
// It never blocks Claude Code: every failure exits 0 silently.

const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const home = process.env.AGENT_TOWN_HOME || path.join(os.homedir(), ".agent-town");
const done = () => process.exit(0);
setTimeout(done, 1500).unref();

try {
  if (!fs.existsSync(path.join(home, "hooks-enabled"))) done();
  const { port } = JSON.parse(fs.readFileSync(path.join(home, "server.json"), "utf8"));
  let raw = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => { raw += c; if (raw.length > 1e6) done(); });
  process.stdin.on("end", () => {
    let input = {};
    try { input = JSON.parse(raw || "{}"); } catch {}
    const body = JSON.stringify({ event: input.hook_event_name, cwd: input.cwd || process.cwd() });
    const req = http.request({ host: "127.0.0.1", port, path: "/api/hook", method: "POST", timeout: 800,
      headers: { "Content-Type": "application/json", "X-Agent-Town": "1", "Content-Length": Buffer.byteLength(body) } }, (res) => { res.resume(); res.on("end", done); });
    req.on("error", done);
    req.on("timeout", () => { req.destroy(); done(); });
    req.end(body);
  });
} catch { done(); }
