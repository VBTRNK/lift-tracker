// Draws the app icons (public/icons/icon-192.png and icon-512.png): a white
// dumbbell on a black square, inside the maskable safe zone (the central
// circle of 80 % diameter). No image library: plain RGBA rows, deflated.
// Run with `node scripts/generate-icons.mjs` after changing the drawing.

import { mkdirSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

const BACKGROUND = [17, 17, 17, 255];
const FOREGROUND = [255, 255, 255, 255];

// Rectangles in fractions of the side: [x0, y0, x1, y1].
const SHAPES = [
  [0.3, 0.47, 0.7, 0.53], // bar
  [0.3, 0.32, 0.37, 0.68], // inner plates
  [0.63, 0.32, 0.7, 0.68],
  [0.23, 0.38, 0.29, 0.62], // outer plates
  [0.71, 0.38, 0.77, 0.62],
];

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function png(size) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4); // filter byte 0, then RGBA
    for (let x = 0; x < size; x++) {
      const fx = (x + 0.5) / size;
      const fy = (y + 0.5) / size;
      const inside = SHAPES.some(([x0, y0, x1, y1]) => fx >= x0 && fx < x1 && fy >= y0 && fy < y1);
      Buffer.from(inside ? FOREGROUND : BACKGROUND).copy(row, 1 + x * 4);
    }
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows), { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const out = new URL("../public/icons/", import.meta.url);
mkdirSync(out, { recursive: true });
for (const size of [192, 512]) {
  writeFileSync(new URL(`icon-${size}.png`, out), png(size));
}
