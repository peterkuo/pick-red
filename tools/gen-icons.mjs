import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}

// Crisp geometric heart SDF for Pick Red icon (normalized coords around 0,0)
function inHeart(x, y) {
  const hx = x * 1.32;
  const hy = -(y + 0.08) * 1.32;
  const a = hx * hx + hy * hy - 0.62;
  return a * a * a - hx * hx * hy * hy * hy * 1.15 < 0;
}

// Small spade accent on back card
function inDiamond(x, y, s) {
  return Math.abs(x) + Math.abs(y) < s;
}

function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x34, 0x57, 0x47];      // Deep pine felt
  const bgDark = [0x24, 0x3e, 0x32];  // Vignette
  const cardBack = [0xe8, 0xe2, 0xd4];// Warm linen
  const cardFront = [0xfb, 0xf9, 0xf4];// Ivory
  const border = [0xc9, 0xc0, 0xae];
  const red = [0xc0, 0x35, 0x2a];     // Signature crimson red
  const ink = [0x22, 0x20, 0x1d];
  const gold = [0xd4, 0xa2, 0x4c];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const rad = Math.hypot(u - 0.5, v - 0.5);
          const t = Math.min(1, rad / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.55,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.55,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.55
          ];

          // Back tilted card (representing matching pair of 10)
          const [bx, by] = rot(u, v, 0.42, 0.52, -14);
          const dBack = roundedRect(bx, by, 0.42, 0.52, 0.21, 0.29, 0.04);
          if (dBack < 0) {
            col = dBack > -0.012 ? border : cardBack;
            if (inDiamond(bx - 0.36, by - 0.33, 0.042)) col = ink;
            if (dBack < -0.032) {
              const inner = roundedRect(bx, by, 0.42, 0.52, 0.165, 0.245, 0.02);
              if (inner > -0.008 && inner < 0) col = gold;
            }
          }

          // Front upright ivory card with big red heart
          const [fx, fy] = rot(u, v, 0.57, 0.49, 8);
          const dShadow = roundedRect(fx - 0.015, fy - 0.02, 0.57, 0.49, 0.22, 0.30, 0.042);
          if (dShadow < 0 && roundedRect(fx, fy, 0.57, 0.49, 0.22, 0.30, 0.042) >= 0) {
            col = [col[0] * 0.62, col[1] * 0.62, col[2] * 0.62];
          }
          const dFront = roundedRect(fx, fy, 0.57, 0.49, 0.22, 0.30, 0.042);
          if (dFront < 0) {
            col = dFront > -0.012 ? border : cardFront;
            const hx = (fx - 0.57) / 0.23;
            const hy = (fy - 0.50) / 0.23;
            if (inHeart(hx, hy)) col = red;
            // Two small corner red diamond pips ("red points")
            if (inDiamond(fx - 0.43, fy - 0.28, 0.038)) col = red;
            if (inDiamond(fx - 0.71, fy - 0.70, 0.038)) col = red;
          }

          rAcc += col[0]; gAcc += col[1]; bAcc += col[2];
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated pick-red icons: 180, 192, 512');
