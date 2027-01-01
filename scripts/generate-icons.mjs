// Draws the app icons (public/icons/loaded-bar-192.png and -512.png): a loaded
// barbell whose plates are a workout's sets, inside the maskable safe zone (the
// central circle of 80 % diameter); only the bar runs off the edge. No image
// library: plain RGBA rows, deflated.
// Run with `node scripts/generate-icons.mjs` after changing the drawing. A
// changed drawing needs a new file name: Chrome can miss a change under the
// same one and leave the installed app on its old icon.

import { mkdirSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

// Dark mode's colours, from src/app/globals.css.
const PAPER = [13, 14, 15, 255];
const INK = [244, 244, 242, 255];
const NOW = [226, 0, 26, 255];
const OPEN = [138, 144, 153, 255];

// Rectangles on a grid of 64 by 64, which both sizes divide into whole pixels:
// [x0, y0, x1, y1, colour]. A later one covers an earlier one.
const GRID = 64;
const SHAPES = [
  [0, 30, 36, 34, INK], // bar, up to the current set
  [36, 30, 54, 34, OPEN], // bar, still to do
  [18, 13, 25, 51, INK], // two sets done
  [27, 13, 34, 51, INK],
  [36, 19, 42, 45, NOW], // the current set
  [44, 23, 49, 41, OPEN], // a set to do, as an outline
  [45, 24, 48, 40, PAPER],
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
      const gx = ((x + 0.5) / size) * GRID;
      const gy = ((y + 0.5) / size) * GRID;
      const top = SHAPES.findLast(([x0, y0, x1, y1]) => gx >= x0 && gx < x1 && gy >= y0 && gy < y1);
      Buffer.from(top ? top[4] : PAPER).copy(row, 1 + x * 4);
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
  writeFileSync(new URL(`loaded-bar-${size}.png`, out), png(size));
}
