"use strict";
// Everything personal lives in ~/.agent-town (or $AGENT_TOWN_HOME), never in
// the package or repo folder:
//   config.json  repos to scan, city, enabled sources
//   todos.json   [{id, title, area, due?, done, source, link?}]
//   TODO.md      optional plain checklist, merged with todos.json
//   links.json   parked tabs: [{id, url, title, note, neighborhood, savedAt, archived, icon?}]
//   state.json   small bookkeeping (quest progress, last hook time)
//   server.json  port of the running server, so hooks can find it

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const home = () => process.env.AGENT_TOWN_HOME || path.join(os.homedir(), ".agent-town");
const file = (name) => path.join(home(), name);

const DEFAULT_CONFIG = {
  repos: [], // absolute paths; repos or folders of repos
  city: "sf",
  sources: { gh: true, claude: true, recentSessions: true },
  todosFile: null, // optional path to a markdown checklist; defaults to ~/.agent-town/TODO.md
  todoSource: null, // free-form note the plugin uses to refresh todos, e.g. {"type":"notion","hint":"Tasks DB"}
  maxWorktrees: 120,
  fetchLinkMeta: true, // fetch a saved link's page title and icon from that site
  allowHosts: [], // extra Host names to accept, e.g. your Tailscale name
  checkUpdates: true, // once a day, ask GitHub (clones) or npm whether a newer Agent Town is out
};

function ensureHome() { fs.mkdirSync(home(), { recursive: true, mode: 0o700 }); }

function readJson(name, fallback) {
  try { return JSON.parse(fs.readFileSync(file(name), "utf8")); } catch { return fallback; }
}

// Write via a temp file so a reader (or the watcher) never sees half a file.
function writeJson(name, value) {
  ensureHome();
  const tmp = file(`.${name}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmp, file(name));
}

function loadConfig() {
  const c = readJson("config.json", null);
  const merged = { ...DEFAULT_CONFIG, ...(c || {}) };
  merged.sources = { ...DEFAULT_CONFIG.sources, ...((c && c.sources) || {}) };
  merged.exists = !!c;
  return merged;
}

function saveConfig(patch) {
  const cur = readJson("config.json", {}) || {};
  const next = { ...cur, ...patch };
  if (patch.sources) next.sources = { ...(cur.sources || {}), ...patch.sources };
  writeJson("config.json", next);
  return loadConfig();
}

const loadState = () => readJson("state.json", {}) || {};
function saveState(patch) { const s = { ...loadState(), ...patch }; writeJson("state.json", s); return s; }

// ---------- todos ----------

const todoId = (source, title) => crypto.createHash("sha1").update(source + "\n" + title).digest("hex").slice(0, 10);
const mdPath = (cfg) => (cfg.todosFile ? cfg.todosFile.replace(/^~(?=$|[\\/])/, os.homedir()) : file("TODO.md"));

// "- [ ] Write launch post @pixel-bakery due:2026-11-01 https://example.com"
const MD_LINE = /^(\s*[-*]\s+\[)([ xX])(\]\s+)(.*)$/;
function parseMarkdown(text) {
  const out = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const m = MD_LINE.exec(line);
    if (!m) return;
    let rest = m[4];
    const take = (re) => { const x = re.exec(rest); if (x) rest = rest.replace(x[0], " "); return x && x[1]; };
    const due = take(/(?:^|\s)due:(\d{4}-\d{2}-\d{2})\b/);
    const area = take(/(?:^|\s)@([\w.\-/]+)/);
    const link = take(/(?:^|\s)(https?:\/\/\S+)/);
    const title = rest.replace(/\s+/g, " ").trim();
    if (!title) return;
    out.push({ id: todoId("md", title), title, area: area || null, due: due || null, done: m[2] !== " ", source: "TODO.md", link: link || null, line: i });
  });
  return out;
}

function clean(t) {
  if (!t || typeof t.title !== "string" || !t.title.trim()) return null;
  const s = (v, n = 300) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
  return {
    id: s(t.id, 80) || todoId(String(t.source || "json"), t.title),
    title: t.title.trim().slice(0, 200),
    area: s(t.area) || s(t.neighborhood),
    due: s(t.due, 30),
    done: !!t.done,
    doneAt: s(t.doneAt, 40),
    source: s(t.source, 40) || "todos.json",
    link: /^https?:\/\//.test(t.link || "") ? t.link.slice(0, 500) : null,
  };
}

function loadTodos(cfg = loadConfig()) {
  const list = [];
  const json = readJson("todos.json", []);
  if (Array.isArray(json)) for (const t of json) { const c = clean(t); if (c) list.push(c); }
  try { for (const t of parseMarkdown(fs.readFileSync(mdPath(cfg), "utf8"))) { delete t.line; list.push(t); } } catch {}
  const seen = new Set();
  return list.filter((t) => !seen.has(t.id) && seen.add(t.id));
}

// Flip a todo's done flag in whichever file it came from.
function setTodoDone(id, done, cfg = loadConfig()) {
  const json = readJson("todos.json", []);
  if (Array.isArray(json)) {
    const hit = json.find((t) => clean(t) && clean(t).id === id);
    if (hit) {
      hit.done = !!done;
      if (done) hit.doneAt = new Date().toISOString(); else delete hit.doneAt;
      writeJson("todos.json", json);
      return true;
    }
  }
  const p = mdPath(cfg);
  let text;
  try { text = fs.readFileSync(p, "utf8"); } catch { return false; }
  const hit = parseMarkdown(text).find((t) => t.id === id);
  if (!hit) return false;
  const lines = text.split(/\r?\n/);
  lines[hit.line] = lines[hit.line].replace(MD_LINE, (_, a, _b, c, d) => a + (done ? "x" : " ") + c + d);
  fs.writeFileSync(p, lines.join("\n"));
  return true;
}

// Append a todo you typed (page, CLI or /town add) to the markdown list.
function addTodo({ title, area, due }, cfg = loadConfig()) {
  title = String(title || "").replace(/[\r\n]+/g, " ").trim().slice(0, 200);
  if (!title) return null;
  let line = `- [ ] ${title}`;
  if (area && /^[\w.\-/]{1,80}$/.test(area)) line += ` @${area}`;
  if (due && /^\d{4}-\d{2}-\d{2}$/.test(due)) line += ` due:${due}`;
  const p = mdPath(cfg);
  ensureHome();
  let text = "";
  try { text = fs.readFileSync(p, "utf8"); } catch {}
  fs.writeFileSync(p, text + (text && !text.endsWith("\n") ? "\n" : "") + line + "\n", { mode: 0o600 });
  return parseMarkdown(line + "\n")[0];
}

// ---------- parked tabs ----------

const loadLinks = () => { const l = readJson("links.json", []); return Array.isArray(l) ? l.filter((x) => x && typeof x.url === "string") : []; };

function normalizeUrl(raw) {
  let s = String(raw || "").trim();
  if (!s || s.length > 2048 || /\s/.test(s)) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) {
    if (!/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#].*)?$/.test(s)) return null; // bare "example.com/x"
    s = "https://" + s;
  }
  try { const u = new URL(s); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; }
}

const cleanNeighborhood = (n) => (typeof n === "string" && /^(?!.*\.\.)\w[\w.\- ]{0,79}$/.test(n.trim()) ? n.trim() : "general");

function addLink({ url, note, neighborhood, title }) {
  const href = normalizeUrl(url);
  if (!href) return null;
  const link = {
    id: crypto.randomBytes(6).toString("hex"),
    url: href,
    title: typeof title === "string" && title.trim() ? title.trim().slice(0, 200) : null,
    note: typeof note === "string" && note.trim() ? note.trim().slice(0, 300) : null,
    neighborhood: cleanNeighborhood(neighborhood),
    savedAt: new Date().toISOString(),
    archived: false,
  };
  writeJson("links.json", [...loadLinks(), link]);
  return link;
}

// Patch one link. Only known fields can change.
function updateLink(id, patch) {
  const links = loadLinks();
  const l = links.find((x) => x.id === id);
  if (!l) return null;
  if ("note" in patch) l.note = typeof patch.note === "string" && patch.note.trim() ? patch.note.trim().slice(0, 300) : null;
  if ("neighborhood" in patch) l.neighborhood = cleanNeighborhood(patch.neighborhood);
  if ("archived" in patch) { l.archived = !!patch.archived; l.archivedAt = l.archived ? new Date().toISOString() : undefined; }
  if (typeof patch.title === "string" && patch.title.trim()) l.title = patch.title.trim().slice(0, 200);
  if (typeof patch.icon === "string" && /^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+$/.test(patch.icon) && patch.icon.length < 60000) l.icon = patch.icon;
  writeJson("links.json", links);
  return l;
}

const STARTER_MD = `# Agent Town todos
# One per line. Optional: @neighborhood (a repo name), due:YYYY-MM-DD, a link.
# Each open item is a construction site in town; check it off to finish the building.

- [ ] Try Agent Town for a day @agent-town
- [ ] Add a second repo to the town
- [x] Read the privacy note
`;

function createStarterTodos(cfg = loadConfig()) {
  const p = mdPath(cfg);
  if (fs.existsSync(p)) return p;
  ensureHome();
  fs.writeFileSync(p, STARTER_MD, { mode: 0o600 });
  return p;
}

// Watch the data folder (not the files: editors and our own writes replace
// files by renaming, which breaks per-file watchers).
function watchHome(onChange) {
  ensureHome();
  let timer = null;
  const fire = (name) => {
    if (name && (String(name).startsWith(".") || ["server.json", "snapshot.json", "server.log"].includes(String(name)))) return;
    clearTimeout(timer);
    timer = setTimeout(onChange, 150);
  };
  const watchers = [];
  try { watchers.push(fs.watch(home(), (_e, name) => fire(name))); } catch {}
  const cfg = loadConfig();
  if (cfg.todosFile) {
    const p = mdPath(cfg);
    try { watchers.push(fs.watch(path.dirname(p), (_e, name) => { if (!name || name === path.basename(p)) fire(name); })); } catch {}
  }
  return () => { clearTimeout(timer); watchers.forEach((w) => w.close()); };
}

module.exports = {
  home, file, ensureHome, readJson, writeJson,
  loadConfig, saveConfig, loadState, saveState,
  loadLinks, addLink, updateLink, normalizeUrl,
  loadTodos, setTodoDone, addTodo, parseMarkdown, createStarterTodos, mdPath, watchHome,
};
