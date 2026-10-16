#!/usr/bin/env node
"use strict";
const { spawn } = require("node:child_process");
const { collect, resolveRepos } = require("../lib/collect");
const { demoData } = require("../lib/demo");
const { createServer, listen } = require("../lib/server");
const pkg = require("../package.json");

const HELP = `agent-town ${pkg.version}
A brick-style pixel city where each git worktree is a citizen.

Usage
  agent-town [dir ...] [options]

  dir         A repo (or any folder inside one), or a folder whose
              subfolders are repos. Defaults to the current directory.

Options
  --demo      Show fake sample data (good for screenshots)
  --port <n>  Port to listen on (default 4747, tries the next free one)
  --no-open   Don't open the browser
  -h, --help  Show this help
  -v, --version

The server only listens on 127.0.0.1. Nothing leaves your machine.`;

function parse(argv) {
  const o = { dirs: [], demo: false, port: 4747, open: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--demo") o.demo = true;
    else if (a === "--no-open") o.open = false;
    else if (a === "--port" || a === "-p") o.port = Number(argv[++i]);
    else if (a.startsWith("--port=")) o.port = Number(a.slice(7));
    else if (a === "-h" || a === "--help") { console.log(HELP); process.exit(0); }
    else if (a === "-v" || a === "--version") { console.log(pkg.version); process.exit(0); }
    else if (a.startsWith("-")) { console.error(`Unknown option ${a}\n\n${HELP}`); process.exit(2); }
    else o.dirs.push(a);
  }
  if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) { console.error("--port must be 1-65535"); process.exit(2); }
  return o;
}

function openBrowser(url) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]]
    : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
    : ["xdg-open", [url]];
  try { spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch {}
}

async function main() {
  const o = parse(process.argv.slice(2));
  let getData;
  if (o.demo) {
    getData = demoData;
  } else {
    const roots = await resolveRepos(o.dirs.length ? o.dirs : [process.cwd()]);
    if (!roots.length) {
      console.error("No git repos found. Run inside a repo, pass repo folders, or try --demo.");
      process.exit(1);
    }
    getData = () => collect(roots);
    console.log(`Watching ${roots.length} repo${roots.length > 1 ? "s" : ""}:\n${roots.map((r) => "  " + r).join("\n")}`);
  }
  const server = createServer(getData);
  const port = await listen(server, o.port);
  const url = `http://127.0.0.1:${port}/`;
  console.log(`\nAgent Town${o.demo ? " (demo)" : ""} is open at ${url}\nPress Ctrl+C to stop.`);
  if (o.open) openBrowser(url);
}

main().catch((e) => { console.error(e && e.message || e); process.exit(1); });
