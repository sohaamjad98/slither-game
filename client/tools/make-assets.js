// Generates the client's original art (Role 4): npm run assets
//
// Every sprite sheet and the bitmap font are drawn here in code, pixel by
// pixel, so the game ships only original assets and they can be changed by
// editing numbers. PNG files are written directly (header, zlib-compressed
// rows, CRC per chunk) with Node's built-in zlib, so no image library is
// needed. The font is also exported as an OTF file for the menu's HTML text.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import opentype from 'opentype.js';
const root = fileURLToPath(new URL('../assets/', import.meta.url));
mkdirSync(root, { recursive: true });
// CRC-32, which every PNG chunk must end with.
function crc(bytes) {
  let n = -1;
  for (const b of bytes) { n ^= b; for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (0xedb88320 & -(n & 1)); }
  return (n ^ -1) >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const size = Buffer.alloc(4), sum = Buffer.alloc(4);
  size.writeUInt32BE(data.length); sum.writeUInt32BE(crc(body));
  return Buffer.concat([size, body, sum]);
}
// Writes an RGBA PNG; pixel(x, y) returns [r, g, b, a?]. Each row starts
// with a 0 byte, PNG's "no filter" marker.
function png(name, w, h, pixel) {
  const rows = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const c = pixel(x, y); const i = y * (w * 4 + 1) + 1 + x * 4;
    rows[i] = c[0]; rows[i + 1] = c[1]; rows[i + 2] = c[2]; rows[i + 3] = c[3] ?? 255;
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(w); header.writeUInt32BE(h, 4);
  header[8] = 8; header[9] = 6;
  writeFileSync(root + name, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]));
}
const clear = [0, 0, 0, 0];
// The six skin colours, in the same order as COLORS in scene.js.
const palette = [[151, 220, 91], [167, 127, 247], [255, 184, 82], [86, 204, 231], [244, 116, 156], [232, 222, 143]];
png('snakes.png', 16 * 6, 16, (x, y) => {
  const c = palette[Math.floor(x / 16)], px = x % 16;
  const radius = Math.hypot(px - 7.5, y - 7.5);
  if (radius > 7.5) return clear;
  const shade = radius > 6.5 ? .45 : y > 9 ? .66 : (px < 6 && y < 6 ? 1.18 : .94);
  return c.map(v => Math.min(255, Math.round(v * shade)));
});
png('pellets.png', 16 * 6, 16, (x, y) => {
  const c = palette[Math.floor(x / 16)], d = Math.hypot(x % 16 - 7.5, y - 7.5);
  if (d < 1.8) return [255, 255, 235];
  if (d < 3) return c;
  return [...c, Math.round(Math.max(0, 1 - d / 8) ** 2 * 95)];
});
png('highlights.png', 16, 16, (x, y) => {
  const radius = Math.hypot(x - 7.5, y - 7.5);
  if (radius > 7.5) return clear;
  return [255, 255, 231, y < 7 ? 200 : 75];
});
png('eyes.png', 16, 16, (x, y) => {
  const eyeY = y < 8 ? 4 : 11;
  if (Math.hypot(x - 10, y - eyeY) > 3) return clear;
  return Math.hypot(x - 11, y - eyeY) < 1.5 ? [20, 24, 40] : [250, 250, 235];
});
const edges = [];
for (let col = -1; col <= 2; col++)for (let row = -1; row <= 1; row++) {
  const cx = col * 24 + 16, cy = row * 28 + (col % 2 ? 0 : 14);
  const vertices = [[-16, 0], [-8, -14], [8, -14], [16, 0], [8, 14], [-8, 14]];
  vertices.forEach(([x, y], i) => {
    const [nx, ny] = vertices[(i + 1) % 6]; edges.push([cx + x, cy + y, cx + nx, cy + ny]);
  });
}
png('hex.png', 48, 28, (x, y) => {
  const line = edges.some(([ax, ay, bx, by]) => {
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy) < .5;
  });
  return line ? [29, 34, 46] : [22, 27, 38];
});
const glyphs = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110',
  C: '01111 10000 10000 10000 10000 10000 01111', D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01111 10000 10000 10111 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001',
  I: '11111 00100 00100 00100 00100 00100 11111', J: '00111 00010 00010 00010 10010 10010 01100',
  K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 11001 10101 10011 10001 10001 10001',
  O: '01110 10001 10001 10001 10001 10001 01110', P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110', V: '10001 10001 10001 10001 10001 01010 00100',
  W: '10001 10001 10001 10101 10101 10101 01010', X: '10001 10001 01010 00100 01010 10001 10001',
  Y: '10001 10001 01010 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111',
  0: '01110 10001 10011 10101 11001 10001 01110', 1: '00100 01100 00100 00100 00100 00100 01110',
  2: '01110 10001 00001 00010 00100 01000 11111', 3: '11110 00001 00001 01110 00001 00001 11110',
  4: '00010 00110 01010 10010 11111 00010 00010', 5: '11111 10000 10000 11110 00001 00001 11110',
  6: '01110 10000 10000 11110 10001 10001 01110', 7: '11111 00001 00010 00100 01000 01000 01000',
  8: '01110 10001 10001 01110 10001 10001 01110', 9: '01110 10001 10001 01111 00001 00001 01110',
  '.': '00000 00000 00000 00000 00000 00110 00110', ':': '00000 00100 00100 00000 00100 00100 00000',
  '-': '00000 00000 00000 11111 00000 00000 00000', '/': '00001 00010 00010 00100 01000 01000 10000',
  '?': '01110 10001 00001 00010 00100 00000 00100', '>': '10000 01000 00100 00010 00100 01000 10000',
};
png('font.png', 96 * 6, 8, (x, y) => {
  const char = String.fromCharCode(32 + Math.floor(x / 6));
  return glyphs[char]?.split(' ')[y]?.[x % 6] === '1' ? [220, 230, 233] : clear;
});
const fontGlyphs = [new opentype.Glyph({ name: '.notdef', advanceWidth: 600, path: new opentype.Path() })];
for (let code = 32; code < 127; code++) {
  const char = String.fromCharCode(code), path = new opentype.Path();
  const rows = (glyphs[char.toUpperCase()] ?? glyphs['?']).split(' ');
  if (char !== ' ') rows.forEach((row, y) => [...row].forEach((bit, x) => {
    if (bit !== '1') return;
    const left = x * 100, bottom = (6 - y) * 100;
    path.moveTo(left, bottom); path.lineTo(left, bottom + 100);
    path.lineTo(left + 100, bottom + 100); path.lineTo(left + 100, bottom); path.close();
  }));
  fontGlyphs.push(new opentype.Glyph({ name: `uni${code.toString(16).padStart(4, '0')}`, unicode: code, advanceWidth: 600, path }));
}
const font = new opentype.Font({
  familyName: 'Slither Pixel', styleName: 'Regular', unitsPerEm: 800,
  ascender: 700, descender: -100, glyphs: fontGlyphs
});
writeFileSync(root + 'slither-pixel.otf', Buffer.from(font.toArrayBuffer()));
console.log('Wrote PNG assets and the matching menu font to client/assets.');
