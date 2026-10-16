"use strict";
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const PUBLIC = path.join(__dirname, "..", "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8" };
const CACHE_MS = 4000;

function createServer(getData) {
  let cached = null, cachedAt = 0, inflight = null;
  const data = async () => {
    if (cached && Date.now() - cachedAt < CACHE_MS) return cached;
    if (!inflight) inflight = Promise.resolve(getData()).then((d) => { cached = d; cachedAt = Date.now(); return d; }).finally(() => { inflight = null; });
    return inflight;
  };

  return http.createServer(async (req, res) => {
    // Only answer requests addressed to this machine by name, which blocks
    // DNS-rebinding pages from reading your worktree list.
    const host = String(req.headers.host || "").replace(/:\d+$/, "");
    if (!["127.0.0.1", "localhost", "[::1]"].includes(host)) { res.writeHead(403).end("forbidden"); return; }
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
    const url = new URL(req.url, "http://localhost");
    const sec = { "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

    if (url.pathname === "/data.json") {
      try {
        const body = JSON.stringify(await data());
        res.writeHead(200, { ...sec, "Content-Type": "application/json; charset=utf-8" }).end(body);
      } catch (e) {
        res.writeHead(500, { ...sec, "Content-Type": "application/json" }).end(JSON.stringify({ error: String(e && e.message || e) }));
      }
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
