"use strict";
// When you park a tab, fetch that page's <title> and favicon once, from that
// site only (turn off with "fetchLinkMeta": false in config.json). The icon
// is stored inline in links.json so the page never loads third-party images.

const MAX_HTML = 512 * 1024;
const MAX_ICON = 40 * 1024;
const UA = "Mozilla/5.0 (compatible; agent-town link preview)";

async function readCapped(res, max) {
  const reader = res.body && res.body.getReader ? res.body.getReader() : null;
  if (!reader) return Buffer.from(await res.arrayBuffer()).subarray(0, max);
  const chunks = []; let n = 0;
  while (n < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value)); n += value.length;
  }
  try { await reader.cancel(); } catch {}
  return Buffer.concat(chunks).subarray(0, max);
}

const decode = (s) => s.replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|#39|nbsp);/gi, (m, e) => {
  const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  if (named[e.toLowerCase()]) return named[e.toLowerCase()];
  const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return Number.isFinite(code) ? String.fromCodePoint(code) : m;
});

function parseHead(html, base) {
  const head = html.slice(0, 200000);
  const og = /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i.exec(head) || /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:title["']/i.exec(head);
  const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head);
  const title = decode(((t && t[1]) || (og && og[1]) || "").replace(/\s+/g, " ").trim()).slice(0, 200) || null;
  let icon = null;
  for (const m of head.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = /rel=["']([^"']+)["']/i.exec(tag);
    const href = /href=["']([^"']+)["']/i.exec(tag);
    if (rel && href && /(^|\s)(shortcut\s+)?icon(\s|$)|apple-touch-icon/i.test(rel[1])) {
      try { icon = new URL(decode(href[1]), base).href; } catch {}
      if (!/apple-touch/i.test(rel[1])) break; // prefer a plain favicon
    }
  }
  return { title, icon };
}

async function get(url, timeoutMs) {
  return fetch(url, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs), headers: { "User-Agent": UA, Accept: "text/html,image/*;q=0.8,*/*;q=0.5" } });
}

async function fetchIcon(url) {
  try {
    const res = await get(url, 4000);
    const type = (res.headers.get("content-type") || "").split(";")[0].trim();
    if (!res.ok || !/^image\//.test(type)) return null;
    const buf = await readCapped(res, MAX_ICON + 1);
    if (!buf.length || buf.length > MAX_ICON) return null;
    return `data:${type};base64,${buf.toString("base64")}`;
  } catch { return null; }
}

async function fetchMeta(url) {
  let title = null, iconUrl = null, finalUrl = url;
  try {
    const res = await get(url, 6000);
    finalUrl = res.url || url;
    const type = res.headers.get("content-type") || "";
    if (res.ok && /html/i.test(type)) {
      const html = (await readCapped(res, MAX_HTML)).toString("utf8");
      ({ title, icon: iconUrl } = parseHead(html, finalUrl));
    } else { try { await res.body?.cancel(); } catch {} }
  } catch {}
  let icon = null;
  for (const u of [iconUrl, (() => { try { return new URL("/favicon.ico", finalUrl).href; } catch { return null; } })()]) {
    if (u && /^https?:/.test(u)) { icon = await fetchIcon(u); if (icon) break; }
  }
  return { title, icon };
}

module.exports = { fetchMeta, parseHead };
