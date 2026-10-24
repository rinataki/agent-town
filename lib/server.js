"use strict";
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const H = require("./home");
const { fetchMeta } = require("./linkmeta");

const PUBLIC = path.join(__dirname, "..", "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".png": "image/png", ".webmanifest": "application/manifest+json", ".js": "text/javascript; charset=utf-8" };
const CACHE_MS = 4000;
const LOCAL = ["127.0.0.1", "localhost", "[::1]"];
const CITIES = ["sf", "nyc", "la", "tokyo"];

function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on("data", (c) => { n += c.length; if (n > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch (e) { reject(e); } });
    req.on("error", reject);
  });
}

function createServer(town) {
  let cached = null, cachedAt = 0, inflight = null;
  const data = async () => {
    if (cached && Date.now() - cachedAt < CACHE_MS) return cached;
    if (!inflight) inflight = town.data().then((d) => { cached = d; cachedAt = Date.now(); return d; }).finally(() => { inflight = null; });
    return inflight;
  };
  const dirty = () => { cachedAt = 0; };
  town.subscribe(dirty);

  return http.createServer(async (req, res) => {
    const sec = { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
    const json = (code, body) => res.writeHead(code, { ...sec, "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(body));

    // Only answer requests addressed to this machine (or a host you listed in
    // config.allowHosts, e.g. your Tailscale name). This blocks DNS-rebinding
    // pages from reading your worktree list.
    const host = String(req.headers.host || "").replace(/:\d+$/, "").toLowerCase();
    const cfg = H.loadConfig();
    // `tailscale serve` adds Tailscale-User-Login to requests from your tailnet.
    const remote = !LOCAL.includes(host) || !!req.headers["tailscale-user-login"];
    if (!LOCAL.includes(host) && !(cfg.allowHosts || []).map((h) => String(h).toLowerCase()).includes(host)) { res.writeHead(403).end("forbidden"); return; }
    if (remote) town.noteRemote();
    const url = new URL(req.url, "http://localhost");

    if (req.method === "POST" || req.method === "PATCH") {
      // Writes need our custom header, which a cross-site page can't send
      // without a CORS preflight we never answer.
      if (req.headers["x-agent-town"] !== "1") { json(403, { error: "missing header" }); return; }
      if (url.pathname === "/api/shutdown") { json(200, { ok: true }); if (town.shutdown) setTimeout(() => town.shutdown(), 50); return; }
      if (town.forceDemo && url.pathname !== "/api/hook") { json(403, { error: "demo mode is read-only" }); return; }
      let body;
      try { body = await readBody(req); } catch { json(400, { error: "bad body" }); return; }
      try {
        if (url.pathname === "/api/hook") { json(200, { ok: await town.hook(body) }); return; }
        if (url.pathname === "/api/links" && req.method === "POST") {
          const link = H.addLink(body);
          if (!link) { json(400, { error: "not a web link" }); return; }
          dirty(); town.broadcast("refresh"); json(200, { ok: true, link });
          if (cfg.fetchLinkMeta !== false && !link.title) {
            fetchMeta(link.url).then((m) => { if (m.title || m.icon) { H.updateLink(link.id, m); dirty(); town.broadcast("refresh"); } }).catch(() => {});
          }
          return;
        }
        const lm = /^\/api\/links\/([a-f0-9]{6,32})$/.exec(url.pathname);
        if (lm && req.method === "PATCH") {
          const allowed = {};
          for (const k of ["note", "neighborhood", "archived"]) if (k in body) allowed[k] = body[k];
          const l = H.updateLink(lm[1], allowed);
          dirty(); town.broadcast("refresh"); json(l ? 200 : 404, { ok: !!l, link: l }); return;
        }
        if (req.method === "PATCH") { json(404, { error: "not found" }); return; }
        if (url.pathname === "/api/todo") {
          const ok = H.setTodoDone(String(body.id || ""), !!body.done);
          dirty(); town.broadcast("refresh"); json(ok ? 200 : 404, { ok }); return;
        }
        if (url.pathname === "/api/todo/add") {
          const t = H.addTodo(body); dirty(); town.broadcast("refresh"); json(t ? 200 : 400, { ok: !!t, todo: t }); return;
        }
        if (url.pathname === "/api/todos/starter") {
          const p = H.createStarterTodos(); dirty(); town.broadcast("refresh"); json(200, { ok: true, path: p }); return;
        }
        if (url.pathname === "/api/config") {
          const cur = H.loadConfig(), patch = {};
          if (CITIES.includes(body.city)) patch.city = body.city;
          if (typeof body.addRepo === "string" && path.isAbsolute(body.addRepo)) patch.repos = [...new Set([...cur.repos, body.addRepo])];
          if (typeof body.removeRepo === "string") patch.repos = (patch.repos || cur.repos).filter((r) => r !== body.removeRepo);
          if (typeof body.allowHost === "string" && /^[a-z0-9.-]{1,253}$/i.test(body.allowHost)) patch.allowHosts = [...new Set([...(cur.allowHosts || []), body.allowHost.toLowerCase()])];
          if (Object.keys(patch).length) H.saveConfig(patch);
          if (patch.repos) town.invalidate();
          dirty(); json(200, { ok: true }); return;
        }
      } catch (e) { json(500, { error: String((e && e.message) || e) }); return; }
      json(404, { error: "not found" }); return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }

    if (url.pathname === "/data.json") {
      try { json(200, await data()); } catch (e) { json(500, { error: String((e && e.message) || e) }); }
      return;
    }
    if (url.pathname === "/api/ping") { json(200, { app: "agent-town", pid: process.pid }); return; }
    if (url.pathname === "/api/candidates") {
      try { json(200, await town.candidates()); } catch { json(200, []); }
      return;
    }
    if (url.pathname === "/events") {
      // Server-sent events: the page refetches /data.json when told to.
      res.writeHead(200, { ...sec, "Content-Type": "text/event-stream", Connection: "keep-alive" });
      res.write("retry: 5000\n\n");
      const off = town.subscribe((m) => res.write(`data: ${m}\n\n`));
      const ping = setInterval(() => res.write(": ping\n\n"), 25000);
      req.on("close", () => { off(); clearInterval(ping); });
      return;
    }

    const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const file = path.join(PUBLIC, path.normalize(rel));
    if (!file.startsWith(PUBLIC + path.sep) || !TYPES[path.extname(file)]) { res.writeHead(404).end("not found"); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404).end("not found"); return; }
      res.writeHead(200, { ...sec, "Content-Type": TYPES[path.extname(file)] }).end(buf);
    });
  });
}

function listen(server, port, tries = 20) {
  return new Promise((resolve, reject) => {
    const attempt = (p, left) => {
      server.once("error", (e) => {
        if (e.code === "EADDRINUSE" && left > 0) attempt(p + 1, left - 1);
        else reject(e);
      });
      server.listen(p, "127.0.0.1", () => resolve(server.address().port));
    };
    attempt(port, tries);
  });
}

module.exports = { createServer, listen };
