#!/usr/bin/env node
"use strict";
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const H = require("../lib/home");
const C = require("../lib/categories");
const { Town } = require("../lib/town");
const { createServer, listen } = require("../lib/server");
const U = require("../lib/update");
const pkg = require("../package.json");

const HELP = `agent-town ${pkg.version}
A tiny pixel-art city where each git worktree is a citizen.

Usage
  agent-town [dir ...] [options]     open the town; it keeps running in the background
  agent-town stop                    close the town
  agent-town scan [--json]           list watched repos and repos found in common code folders
  agent-town config                  print your config
  agent-town config add <dir ...>    watch more repos (or folders of repos)
  agent-town config remove <dir>     stop watching a repo
  agent-town config set <key> <val>  city | todosFile | todoSource | maxWorktrees | gh | claude | recentSessions | checkUpdates | categories (comma-separated) | categoryFloorMin
  agent-town category                list areas inside your repos (e.g. Billing in a monorepo)
  agent-town category add <repo> <Name> [--path <folder>]... [--keyword <word>]...
                                     add or update one; a branch joins it when it changes files
                                     in a folder, else when its name has a keyword (default: the name)
  agent-town category remove <repo> <Name>
  agent-town todos [--json]          show where todos are read from (or list them)
  agent-town todos add <title> [@repo|@repo/Category|@category] [due:YYYY-MM-DD]
                                     add a todo to your list
  agent-town todos import <file|->   replace todos from one source with a JSON array
  agent-town hooks on|off|status     let Claude Code hooks report live status (plugin only)
  agent-town autostart on|off        start the town quietly when you log in
  agent-town app install|uninstall   (macOS) build Agent Town.app: its own window and Dock icon
  agent-town update [--check]        get the latest version and restart the town (--check: only look)

  dir         A repo (or any folder inside one), or a folder whose
              subfolders are repos. Defaults to your config, the current
              repo, and repos from recent Claude Code sessions.

Options
  --demo      Show fake sample data (good for screenshots)
  --port <n>  Port to listen on (default 4747, tries the next free one)
  --no-open   Don't open the browser
  --foreground  Keep the server attached to this terminal (Ctrl+C stops it)
  -h, --help  Show this help
  -v, --version

Your data lives in ${H.home()}. The server only listens on 127.0.0.1.`;

const die = (msg, code = 2) => { console.error(msg); process.exit(code); };
const abs = (p) => path.resolve(p.replace(/^~(?=$|[\\/])/, os.homedir()));

function openBrowser(url) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]]
    : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
    : ["xdg-open", [url]];
  try { spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch {}
}

// Is a town already running? Resolves to { port, pid } or null.
function running() {
  const s = H.readJson("server.json", null);
  if (!s || !s.port) return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port: s.port, path: "/api/ping", timeout: 800 }, (res) => {
      let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => { try { const j = JSON.parse(b); resolve(j.app === "agent-town" ? { port: s.port, pid: j.pid } : null); } catch { resolve(null); } });
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => { req.destroy(); resolve(null); });
  });
}
const runningPort = async () => { const r = await running(); return r && r.port; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Start a copy of this command detached from the terminal, wait until it
// answers, then return. Its output goes to ~/.agent-town/server.log.
async function startInBackground(argv) {
  H.ensureHome();
  const log = H.file("server.log");
  try { if (fs.statSync(log).size > 1e6) fs.truncateSync(log, 0); } catch {}
  const fd = fs.openSync(log, "a");
  const child = spawn(process.execPath, [__filename, ...argv, "--foreground", "--no-open"], { detached: true, stdio: ["ignore", fd, fd], cwd: process.cwd(), windowsHide: true });
  child.unref();
  for (let i = 0; i < 75; i++) {
    await sleep(200);
    const p = await runningPort();
    if (p) return p;
    if (child.exitCode !== null) break;
  }
  die(`Agent Town didn't start. See ${log}`, 1);
}

async function serve(argv) {
  const o = { dirs: [], demo: false, port: 4747, open: true, portSet: false, foreground: false, afterPid: 0 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--demo") o.demo = true;
    else if (a === "--no-open") o.open = false;
    else if (a === "--foreground") o.foreground = true;
    else if (a === "--after-pid") o.afterPid = Number(argv[++i]);
    else if (a === "--port" || a === "-p") { o.port = Number(argv[++i]); o.portSet = true; }
    else if (a.startsWith("--port=")) { o.port = Number(a.slice(7)); o.portSet = true; }
    else if (a.startsWith("-")) die(`Unknown option ${a}\n\n${HELP}`);
    else o.dirs.push(a);
  }
  if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) die("--port must be 1-65535");
  // A restart (after an update) waits for the old server to let go of the port.
  if (o.afterPid) for (let i = 0; i < 100; i++) { try { process.kill(o.afterPid, 0); } catch { break; } await sleep(100); }

  if (!o.demo) {
    const p = await runningPort();
    if (p) {
      const url = `http://127.0.0.1:${p}/`;
      console.log(`Agent Town is already running at ${url}${o.dirs.length ? "\nTo watch different repos, run `agent-town stop` first." : ""}`);
      if (o.open) openBrowser(url);
      return;
    }
    if (!o.foreground) {
      const port = await startInBackground(argv.filter((a) => a !== "--no-open"));
      const url = `http://127.0.0.1:${port}/`;
      console.log(`Agent Town is open at ${url}\nIt keeps running in the background. Close it with \`agent-town stop\` or the Close button on the page.`);
      if (o.open) openBrowser(url);
      return;
    }
  }

  const town = new Town({ demo: o.demo, dirs: o.dirs });
  const server = createServer(town);
  const port = await listen(server, o.port);
  const url = `http://127.0.0.1:${port}/`;
  if (!o.demo) {
    H.writeJson("server.json", { port, pid: process.pid, startedAt: new Date().toISOString() });
    const cleanup = () => { try { if ((H.readJson("server.json", {}) || {}).pid === process.pid) fs.unlinkSync(H.file("server.json")); } catch {} process.exit(0); };
    process.on("SIGINT", cleanup);
    process.on("SIGTERM", cleanup);
    town.shutdown = () => { server.close(); setTimeout(cleanup, 100); };
    // Restart on the same port with the same repos, running whatever code is
    // on disk now (after an update). The page reconnects by itself.
    town.restart = () => {
      H.ensureHome();
      const fd = fs.openSync(H.file("server.log"), "a");
      spawn(process.execPath, [__filename, ...o.dirs, "--port", String(port), "--foreground", "--no-open", "--after-pid", String(process.pid)], { detached: true, stdio: ["ignore", fd, fd], cwd: process.cwd(), windowsHide: true }).unref();
      town.shutdown();
    };
    H.watchHome(() => town.invalidate());
    // Once a day (and never if checkUpdates is off): is a newer version out?
    let wasAvailable = U.status().available;
    const tick = () => U.check().then((s) => { if (s.available && !wasAvailable) town.broadcast("refresh"); wasAvailable = s.available; }).catch(() => {});
    setTimeout(tick, 20000).unref();
    setInterval(tick, 3 * 3600e3).unref();
  }
  if (o.demo) town.shutdown = () => process.exit(0);
  console.log(`Agent Town${o.demo ? " (demo)" : ""} is open at ${url}\nEverything stays on your machine. Press Ctrl+C to stop.`);
  if (o.open) openBrowser(url);
  if (!o.demo) {
    town.roots().then((r) => {
      console.log(r.length ? `Watching ${r.length} repo${r.length > 1 ? "s" : ""}:\n${r.map((x) => "  " + x).join("\n")}` : "No repos found yet, so the town shows sample data. Run inside a repo or `agent-town config add <dir>`.");
    }).catch(() => {});
  }
}

async function stop() {
  const r = await running();
  if (!r) { try { fs.unlinkSync(H.file("server.json")); } catch {} console.log("Agent Town isn't running."); return; }
  try { process.kill(r.pid, "SIGTERM"); } catch { die(`Couldn't stop process ${r.pid}.`, 1); }
  for (let i = 0; i < 25 && (await runningPort()); i++) await sleep(200);
  console.log("Agent Town closed. Your tabs, todos and settings are saved; run `agent-town` to open it again.");
}

async function scan(argv) {
  const town = new Town();
  const [roots, cands] = await Promise.all([town.roots(), town.candidates()]);
  if (argv.includes("--json")) { console.log(JSON.stringify({ watching: roots, candidates: cands.map((c) => c.path) }, null, 2)); return; }
  console.log(`Watching (${roots.length}):`); roots.forEach((r) => console.log("  " + r));
  console.log(`\nFound in common code folders, not watched yet (${cands.length}):`); cands.forEach((c) => console.log("  " + c.path));
  if (cands.length) console.log("\nAdd some with: agent-town config add <dir ...>");
}

function config(argv) {
  const [sub, ...rest] = argv;
  if (!sub) { const c = H.loadConfig(); delete c.exists; console.log(JSON.stringify(c, null, 2)); return; }
  const cur = H.loadConfig();
  if (sub === "add") {
    if (!rest.length) die("config add needs at least one folder");
    H.saveConfig({ repos: [...new Set([...cur.repos, ...rest.map(abs)])] });
  } else if (sub === "remove") {
    const drop = new Set(rest.map(abs));
    H.saveConfig({ repos: cur.repos.filter((r) => !drop.has(r)) });
  } else if (sub === "set") {
    const [key, ...vals] = rest; const val = vals.join(" ");
    const bool = (v) => (/^(1|true|on|yes)$/i.test(v) ? true : /^(0|false|off|no)$/i.test(v) ? false : die(`${key} must be on or off`));
    if (key === "city") { if (!["sf", "nyc", "la", "tokyo"].includes(val)) die("city must be sf, nyc, la or tokyo"); H.saveConfig({ city: val }); }
    else if (key === "todosFile") H.saveConfig({ todosFile: val ? abs(val) : null });
    else if (key === "todoSource") { let v = val; try { v = JSON.parse(val); } catch {} H.saveConfig({ todoSource: v || null }); }
    else if (key === "maxWorktrees") { const n = Number(val); if (!(n >= 1 && n <= 1000)) die("maxWorktrees must be 1-1000"); H.saveConfig({ maxWorktrees: n }); }
    else if (["gh", "claude", "recentSessions"].includes(key)) H.saveConfig({ sources: { [key]: bool(val) } });
    else if (key === "checkUpdates") H.saveConfig({ checkUpdates: bool(val) });
    else if (key === "categoryFloorMin") { const n = Number(val); if (!(Number.isInteger(n) && n >= 1 && n <= 50)) die("categoryFloorMin must be a whole number 1-50"); H.saveConfig({ categoryFloorMin: n }); }
    else if (key === "categories") {
      const want = val.split(",").map((x) => x.trim()).filter(Boolean), kept = H.cleanCategories(want);
      const bad = want.filter((x) => !kept.some((k) => k.toLowerCase() === x.toLowerCase()));
      if (bad.length) die(`Category names are one word (letters, digits, . - _ /), not \"Personal\", at most 12: ${bad.join(", ")}`);
      H.saveConfig({ categories: kept });
    }
    else die(`Unknown config key ${key}`);
  } else die(`Unknown config command ${sub}`);
  console.log(`Saved ${H.file("config.json")}`);
}

function category(argv) {
  const [sub, repo, name, ...rest] = argv;
  const cfg = H.loadConfig(), all = cfg.repoCategories;
  if (!sub || sub === "list") {
    const repos = Object.keys(all);
    if (!repos.length) { console.log("No repo categories yet. Add one with:\n  agent-town category add <repo> <Name> --path <folder> [--keyword <word>]"); return; }
    for (const r of repos) {
      console.log(r);
      for (const c of all[r]) console.log(`  ${c.name}${c.paths.length ? `  folders: ${c.paths.join(", ")}` : ""}${c.keywords.length ? `  keywords: ${c.keywords.join(", ")}` : ""}`);
    }
    console.log(`\nA category with ${cfg.categoryFloorMin}+ citizens gets its own floor (agent-town config set categoryFloorMin <n>).`);
    return;
  }
  if (!repo || !name) die(`Usage: agent-town category ${sub === "remove" ? "remove <repo> <Name>" : "add <repo> <Name> [--path <folder>]... [--keyword <word>]..."}`);
  repo.includes("/") && die("Give the repo's folder name (e.g. tempohq-node), not a path");
  const list = (all[repo] || []).slice(), at = list.findIndex((c) => c.name.toLowerCase() === name.toLowerCase());
  if (sub === "remove") {
    if (at < 0) die(`${repo} has no category called ${name}`);
    list.splice(at, 1);
  } else if (sub === "add") {
    if (!C.NAME_RE.test(name)) die("Category names are one word: letters, digits, . - _ (no spaces or /)");
    const paths = [], keywords = [];
    for (let i = 0; i < rest.length; i++) {
      const flag = rest[i], v = rest[i + 1];
      if ((flag === "--path" || flag === "--keyword") && v === undefined) die(`${flag} needs a value`);
      if (flag === "--path") { const p = C.cleanPath(v); if (!p) die(`Not a folder inside the repo: ${v}`); paths.push(p); i++; }
      else if (flag === "--keyword") { keywords.push(v); i++; }
      else die(`Unknown option ${flag}`);
    }
    const c = C.cleanCategory({ name, paths, keywords: keywords.length ? keywords : [name] });
    if (keywords.length && c.keywords.length !== new Set(keywords.map((k) => k.toLowerCase())).size) die("Keywords are one word each: letters, digits, . - _");
    if (at >= 0) list[at] = c; else list.push(c);
    if (list.length > 20) die("At most 20 categories per repo");
  } else die(`Unknown category command ${sub}`);
  const next = { ...all };
  if (list.length) next[repo] = list; else delete next[repo];
  H.saveConfig({ repoCategories: next });
  console.log(`Saved ${H.file("config.json")}. ${repo} is matched by its folder name; a running town picks this up right away.`);
}

async function todos(argv) {
  const [sub, src] = argv;
  if (sub === "add") {
    const words = argv.slice(1);
    let area = null, due = null;
    const title = words.filter((w) => { if (/^@[\w.\-/]+$/.test(w)) { area = w.slice(1); return false; } if (/^due:\d{4}-\d{2}-\d{2}$/.test(w)) { due = w.slice(4); return false; } return true; }).join(" ");
    const t = H.addTodo({ title, area, due });
    if (!t) die("Usage: agent-town todos add <title> [@neighborhood] [due:YYYY-MM-DD]");
    console.log(`Added "${t.title}" to ${H.mdPath(H.loadConfig())}`);
    return;
  }
  if (sub === "import") {
    const text = !src || src === "-" ? fs.readFileSync(0, "utf8") : fs.readFileSync(abs(src), "utf8");
    let incoming;
    try { incoming = JSON.parse(text); } catch { die("todos import expects a JSON array"); }
    if (!Array.isArray(incoming)) die("todos import expects a JSON array");
    const sources = new Set(incoming.map((t) => (t && t.source) || "todos.json"));
    const keep = (H.readJson("todos.json", []) || []).filter((t) => !sources.has(t.source || "todos.json"));
    const next = [...keep, ...incoming.filter((t) => t && typeof t.title === "string")];
    H.writeJson("todos.json", next);
    console.log(`Saved ${incoming.length} todo${incoming.length === 1 ? "" : "s"} from ${[...sources].join(", ")} to ${H.file("todos.json")}`);
    return;
  }
  const list = H.loadTodos();
  if (sub === "--json") { console.log(JSON.stringify(list, null, 2)); return; }
  console.log(`Todos are read from:\n  ${H.file("todos.json")}\n  ${H.mdPath(H.loadConfig())}\n\n${list.filter((t) => !t.done).length} open, ${list.filter((t) => t.done).length} done.`);
}

function hooks(argv) {
  const marker = H.file("hooks-enabled");
  const sub = argv[0] || "status";
  if (sub === "on") { H.ensureHome(); fs.writeFileSync(marker, "Claude Code hooks may report session status to the local Agent Town server.\n"); console.log("Live hooks on. Citizens light up as Claude Code works (needs the Agent Town plugin)."); }
  else if (sub === "off") { try { fs.unlinkSync(marker); } catch {} console.log("Live hooks off. The plugin's hooks now exit immediately."); }
  else console.log(fs.existsSync(marker) ? "on" : "off");
}

// The app and autostart remember which copy of agent-town to run. A copy in
// the npx cache can vanish, so install a lasting one (npm i -g) and use that.
function stableCli() {
  const here = path.resolve(__filename);
  if (U.installKind() !== "npx") return here;
  const { execFileSync } = require("node:child_process");
  console.log(`This copy runs from the npx cache, which can be cleared. Installing ${pkg.name} for good (npm i -g)…`);
  try { execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["i", "-g", `${pkg.name}@${pkg.version}`], { stdio: "inherit", cwd: os.homedir() }); } catch { console.log("That didn't work, so this copy will be used. Run `npm i -g agent-town` and try again to make it last."); return here; }
  const g = U.globalRoot(pkg.name);
  return g ? path.join(g, "bin", "agent-town.js") : here;
}

function autostart(argv) {
  const sub = argv[0];
  const bin = sub === "on" ? stableCli() : path.resolve(__filename);
  const node = process.execPath;
  let file, body, after = null;
  if (process.platform === "darwin") {
    file = path.join(os.homedir(), "Library", "LaunchAgents", "dev.agent-town.plist");
    body = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>dev.agent-town</string>
  <key>ProgramArguments</key><array><string>${node}</string><string>${bin}</string><string>--foreground</string><string>--no-open</string></array>
  <key>RunAtLoad</key><true/>
  <key>WorkingDirectory</key><string>${os.homedir()}</string>
  <key>StandardOutPath</key><string>${H.file("server.log")}</string>
  <key>StandardErrorPath</key><string>${H.file("server.log")}</string>
</dict></plist>
`;
    after = (on) => spawn("launchctl", on ? ["load", "-w", file] : ["unload", "-w", file], { stdio: "ignore" }).on("error", () => {});
  } else if (process.platform === "win32") {
    file = path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "agent-town.cmd");
    body = `@echo off\r\nstart "" /min "${node}" "${bin}" --foreground --no-open\r\n`;
  } else {
    file = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "autostart", "agent-town.desktop");
    body = `[Desktop Entry]\nType=Application\nName=Agent Town\nExec="${node}" "${bin}" --foreground --no-open\nX-GNOME-Autostart-enabled=true\n`;
  }
  if (sub === "on") {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    if (after) { try { after(false); } catch {} setTimeout(() => after(true), 300); }
    H.saveConfig({ morning: true });
    console.log(`Agent Town will start when you log in.\n  ${file}\nTurn it off with: agent-town autostart off`);
  } else if (sub === "off") {
    if (after && fs.existsSync(file)) after(false);
    try { fs.unlinkSync(file); } catch {}
    H.saveConfig({ morning: false });
    console.log("Autostart off.");
  } else console.log(fs.existsSync(file) ? `on (${file})` : "off");
}

// Build the native Mac app from mac/AgentTown.swift with the Swift compiler
// from Xcode's command line tools, and put it in /Applications.
function app(argv) {
  const sub = argv[0];
  if (process.platform !== "darwin") die("The Agent Town app is macOS-only. In Chrome or Edge, open the town and choose Install from the address bar menu instead.", 1);
  const { execFileSync } = require("node:child_process");
  const root = path.join(__dirname, "..");
  const sysApps = "/Applications";
  const userApps = path.join(os.homedir(), "Applications");
  const canWrite = (d) => { try { fs.accessSync(d, fs.constants.W_OK); return true; } catch { return false; } };
  const existing = [sysApps, userApps].map((d) => path.join(d, "Agent Town.app")).find((p) => fs.existsSync(p));
  if (sub === "uninstall") {
    if (!existing) { console.log("Agent Town.app isn't installed."); return; }
    fs.rmSync(existing, { recursive: true, force: true });
    console.log(`Removed ${existing}. Your town data in ${H.home()} is untouched.`);
    return;
  }
  if (sub !== "install") die("Usage: agent-town app install|uninstall");
  try { execFileSync("xcrun", ["--find", "swiftc"], { stdio: "ignore" }); } catch { die("Building the app needs Apple's command line tools. Run: xcode-select --install", 1); }
  const destDir = canWrite(sysApps) ? sysApps : (fs.mkdirSync(userApps, { recursive: true }), userApps);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agent-town-app-"));
  const bundle = path.join(tmp, "Agent Town.app");
  const contents = path.join(bundle, "Contents");
  fs.mkdirSync(path.join(contents, "MacOS"), { recursive: true });
  fs.mkdirSync(path.join(contents, "Resources"), { recursive: true });
  const cli = stableCli();
  console.log("Building Agent Town.app (this takes about a minute)…");
  execFileSync("xcrun", ["swiftc", "-O", path.join(root, "mac", "AgentTown.swift"), "-o", path.join(contents, "MacOS", "AgentTown")], { stdio: "inherit" });
  fs.copyFileSync(path.join(root, "mac", "AppIcon.icns"), path.join(contents, "Resources", "AppIcon.icns"));
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");
  fs.writeFileSync(path.join(contents, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Agent Town</string>
  <key>CFBundleDisplayName</key><string>Agent Town</string>
  <key>CFBundleIdentifier</key><string>dev.agent-town.app</string>
  <key>CFBundleExecutable</key><string>AgentTown</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${esc(pkg.version)}</string>
  <key>CFBundleVersion</key><string>${esc(pkg.version)}</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>AgentTownNode</key><string>${esc(process.execPath)}</string>
  <key>AgentTownCLI</key><string>${esc(cli)}</string>
</dict></plist>
`);
  try { execFileSync("codesign", ["--force", "--deep", "--sign", "-", bundle], { stdio: "ignore" }); } catch {}
  const dest = path.join(destDir, "Agent Town.app");
  if (existing && existing !== dest) fs.rmSync(existing, { recursive: true, force: true });
  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(bundle, dest);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`Installed ${dest}\nOpen it from Launchpad, Spotlight or Finder, and keep it in the Dock. Quitting the app closes the town.`);
}

// agent-town update [--check]
async function update(argv) {
  const onlyCheck = argv.includes("--check");
  process.stdout.write("Checking for updates… ");
  const s = await U.check({ force: true });
  console.log("");
  if (s.error) die(s.error, 1);
  if (!s.available) { console.log(s.note || `You're up to date (${s.current}).`); return; }
  const what = s.kind === "git" ? `${s.behind} new change${s.behind > 1 ? "s" : ""} on ${s.defaultBranch}${s.summary ? `, latest: "${s.summary}"` : ""}` : `${s.latest} is out (you have ${s.current})`;
  console.log(`Update available: ${what}.`);
  if (s.note) { console.log(s.note); return; }
  if (onlyCheck) { console.log(s.canApply ? "Run `agent-town update` to install it." : `Run: ${s.how}`); return; }
  if (!s.canApply) { console.log(`This copy can't update itself. Run: ${s.how}`); return; }
  const r = await U.apply();
  if (!r.ok) die(r.error, 1);
  console.log(r.to !== r.from ? `Updated Agent Town ${r.from} → ${r.to}.` : "Updated Agent Town.");
  const was = await running();
  if (!was) { console.log("Run `agent-town` to open it."); return; }
  // Ask the running town to restart itself on the new code.
  await new Promise((resolve) => {
    const req = http.request({ host: "127.0.0.1", port: was.port, path: "/api/restart", method: "POST", headers: { "X-Agent-Town": "1", "Content-Type": "application/json" }, timeout: 3000 }, (res) => { res.resume(); res.on("end", resolve); });
    req.on("error", resolve); req.on("timeout", () => { req.destroy(); resolve(); }); req.end("{}");
  });
  for (let i = 0; i < 75; i++) { await sleep(200); const now = await running(); if (now && now.pid !== was.pid) { console.log(`Your town restarted on the new version at http://127.0.0.1:${now.port}/`); return; } }
  console.log("The town is restarting. If it doesn't come back, run `agent-town`.");
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("-h") || argv.includes("--help")) { console.log(HELP); return; }
  if (argv.includes("-v") || argv.includes("--version")) { console.log(pkg.version); return; }
  const cmds = { stop, scan, config, category, todos, hooks, autostart, app, update };
  if (cmds[argv[0]]) return cmds[argv[0]](argv.slice(1));
  return serve(argv);
}

main().catch((e) => { console.error((e && e.message) || e); process.exit(1); });
