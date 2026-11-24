// Draws the app's icons and writes them to public/icons/. The glyph is a
// plain white "T" on the site's blue, drawn here from rectangles: no artwork
// is downloaded. Run it again after changing a colour or a size:
//
//   node tools/icons/generate.ts
//
// The files are committed; the site never runs this script.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";

const BLUE = [0x1d, 0x4e, 0xd8] as const;
const WHITE = [0xff, 0xff, 0xff] as const;

type Shape = {
  /** The side of the square image, in pixels. */
  size: number;
  /** The radius of the corners, as a share of the side; 0 fills the square. */
  corner: number;
  /** The glyph's size, as a share of the side. */
  glyph: number;
};

/** True inside the rounded square that carries the colour. */
function inBackground(x: number, y: number, corner: number): boolean {
  if (corner === 0) return true;
  const nearX = Math.min(x, 1 - x);
  const nearY = Math.min(y, 1 - y);
  if (nearX >= corner || nearY >= corner) return true;
  return Math.hypot(corner - nearX, corner - nearY) <= corner;
}

/** True inside the "T": a bar across the top and a stem down the middle. */
function inGlyph(x: number, y: number, scale: number): boolean {
  // The glyph's own square, centred, from 0 to 1 on both axes.
  const u = (x - 0.5) / scale + 0.5;
  const v = (y - 0.5) / scale + 0.5;
  const bar = u >= 0.1 && u <= 0.9 && v >= 0.12 && v <= 0.34;
  const stem = u >= 0.39 && u <= 0.61 && v >= 0.12 && v <= 0.9;
  return bar || stem;
}

const SAMPLES = 4;

/** The image as rows of RGBA bytes, each pixel averaged over 16 samples. */
function draw({ size, corner, glyph }: Shape): Buffer {
  const pixels = Buffer.alloc(size * size * 4);
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      for (let dy = 0; dy < SAMPLES; dy += 1) {
        for (let dx = 0; dx < SAMPLES; dx += 1) {
          const x = (column + (dx + 0.5) / SAMPLES) / size;
          const y = (row + (dy + 0.5) / SAMPLES) / size;
          if (!inBackground(x, y, corner)) continue;
          const colour = inGlyph(x, y, glyph) ? WHITE : BLUE;
          red += colour[0];
          green += colour[1];
          blue += colour[2];
          alpha += 1;
        }
      }
      const at = (row * size + column) * 4;
      if (alpha > 0) {
        pixels[at] = Math.round(red / alpha);
        pixels[at + 1] = Math.round(green / alpha);
        pixels[at + 2] = Math.round(blue / alpha);
      }
      pixels[at + 3] = Math.round((255 * alpha) / (SAMPLES * SAMPLES));
    }
  }
  return pixels;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A PNG file: 8 bits per channel, RGBA, no filter. */
function png(shape: Shape): Buffer {
  const { size } = shape;
  const pixels = draw(shape);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bits per channel
  header[9] = 6; // RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let row = 0; row < size; row += 1) {
    // Each row starts with its filter type: 0, none.
    pixels.copy(rows, row * (size * 4 + 1) + 1, row * size * 4, (row + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const ICONS: Record<string, Shape> = {
  "icon-192.png": { size: 192, corner: 0.18, glyph: 0.72 },
  "icon-512.png": { size: 512, corner: 0.18, glyph: 0.72 },
  // A launcher may crop a maskable icon to a circle: the square is filled
  // and the glyph stays inside the central 80%.
  "icon-maskable-512.png": { size: 512, corner: 0, glyph: 0.56 },
  // iOS rounds the corners itself and shows transparency as black.
  "apple-touch-icon.png": { size: 180, corner: 0, glyph: 0.72 },
};

const directory = path.join(import.meta.dirname, "..", "..", "public", "icons");
mkdirSync(directory, { recursive: true });
for (const [name, shape] of Object.entries(ICONS)) {
  writeFileSync(path.join(directory, name), png(shape));
  console.log(`${name}: ${shape.size} × ${shape.size}`);
}
