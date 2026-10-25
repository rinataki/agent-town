#!/usr/bin/env node
"use strict";
// Draws the Agent Town app icon as 32x32 pixel art and writes it, scaled up
// with hard edges, as PNGs for the web app and the Mac app. No dependencies.
//   node tools/make-icons.js

const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const S = 32;
const px = new Uint8Array(S * S * 4);
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), 255];
function set(x, y, c) { if (x < 0 || y < 0 || x >= S || y >= S) return; const i = (y * S + x) * 4; px.set(typeof c === "string" ? hex(c) : c, i); }
function rect(x, y, w, h, c) { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) set(i, j, c); }
const inside = (x, y) => { // rounded square, 1px margin, corner radius 6
  const r = 6, lo = 1, hi = S - 2;
  if (x < lo || y < lo || x > hi || y > hi) return false;
  const cx = x < lo + r ? lo + r : x > hi - r ? hi - r : x, cy = y < lo + r ? lo + r : y > hi - r ? hi - r : y;
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r + 2;
};

// sky
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (inside(x, y)) set(x, y, y < 10 ? "#7cc4f2" : y < 18 ? "#9fd5f5" : "#c3e6f8");
// sun
rect(5, 5, 4, 4, "#ffd43b"); rect(6, 4, 2, 6, "#ffd43b"); rect(4, 6, 6, 2, "#ffd43b");
// back tower (blue glass)
rect(17, 8, 7, 16, "#3b8fb8"); rect(23, 8, 1, 16, "#2c6d8e");
for (let y = 10; y < 23; y += 3) for (let x = 18; x < 23; x += 2) set(x, y, y % 2 ? "#ffe089" : "#cfe9f6");
rect(17, 6, 7, 2, "#3b8fb8"); rect(17, 6, 7, 1, "#4fa3cc"); rect(21, 5, 2, 1, "#aab2ba"); // flat roof + hatch
// front building (warm brick)
rect(7, 14, 10, 10, "#e8590c"); rect(16, 14, 1, 10, "#b8470a");
rect(7, 12, 10, 2, "#f07f3a"); rect(7, 12, 10, 1, "#f59c64"); rect(12, 10, 3, 2, "#cfd4d8"); set(14, 10, "#aab2ba"); // flat roof + AC unit
for (const [x, y] of [[8, 16], [11, 16], [14, 16], [8, 19], [14, 19]]) rect(x, y, 2, 2, (x + y) % 3 ? "#fff1d6" : "#ffe089");
rect(11, 19, 2, 5, "#5b2b20"); // door
// grass with a few tufts and a flower
rect(1, 24, 30, 7, "#62a845");
for (const x of [3, 9, 15, 20]) { set(x, 25, "#4f8f36"); set(x + 1, 26, "#4f8f36"); }
set(29, 26, "#fff4e6");
rect(1, 28, 30, 3, "#9b5636");
// a citizen (big round head, chibi style) and their robot sidekick
rect(24, 15, 3, 1, "#2b1d14"); rect(23, 16, 5, 2, "#2b1d14"); rect(23, 18, 5, 2, "#e0ac69"); rect(24, 20, 3, 1, "#e0ac69"); // hair, head
set(24, 18, "#222"); set(26, 18, "#222"); // eyes
rect(24, 21, 3, 3, "#2f6fdb"); set(23, 22, "#2f6fdb"); set(27, 22, "#2f6fdb"); rect(24, 24, 1, 2, "#2d3a55"); rect(26, 24, 1, 2, "#2d3a55"); // body, arms, legs
rect(28, 17, 3, 3, "#7d8a98"); rect(28, 19, 3, 1, "#5f6b78"); set(29, 18, "#7ee8fa"); set(29, 16, "#4a525c"); set(29, 15, "#51cf66"); // sidekick: body, eye, antenna
// The Mac icon is full-bleed (macOS applies its own rounded mask); the web
// icon is clipped to a rounded square.
const full = Uint8Array.from(px);
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (!inside(x, y)) {
  // extend sky/ground into the corners for the full-bleed version
  const src = (Math.min(S - 2, Math.max(1, y)) * S + Math.min(S - 2, Math.max(1, x))) * 4;
  full.set(px.subarray(src, src + 4).some((v, i) => i === 3 && v) ? px.subarray(src, src + 4) : (y < 16 ? hex("#7cc4f2") : hex("#9b5636")), (y * S + x) * 4);
  px.set([0, 0, 0, 0], (y * S + x) * 4);
}

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf) => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, src = px) {
  const k = size / S, rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) { const i = (Math.floor(y / k) * S + Math.floor(x / k)) * 4; row.set(src.subarray(i, i + 4), 1 + x * 4); }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows), { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const root = path.join(__dirname, "..");
const web = path.join(root, "public", "icons");
fs.mkdirSync(web, { recursive: true });
for (const size of [32, 192, 512]) fs.writeFileSync(path.join(web, `icon-${size}.png`), png(size));
const set_ = path.join(root, "mac", "AppIcon.iconset");
fs.mkdirSync(set_, { recursive: true });
for (const s of [16, 32, 128, 256, 512]) {
  fs.writeFileSync(path.join(set_, `icon_${s}x${s}.png`), png(s, full));
  fs.writeFileSync(path.join(set_, `icon_${s}x${s}@2x.png`), png(s * 2, full));
}
console.log("Wrote public/icons/*.png and mac/AppIcon.iconset/");
