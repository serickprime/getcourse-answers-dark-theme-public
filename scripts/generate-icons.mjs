// Generates the extension PNG icons. Run with: node scripts/generate-icons.mjs
//
// The icons are committed to the repository so the extension can be loaded
// unpacked without a build step. Re-run this script only when the icon design
// changes.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encodePng } from "./lib/png.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "icons");
const SIZES = [16, 32, 48, 128];

// Graphite palette (approved).
const BACKDROP = [0x1e, 0x1e, 0x1e, 0xff]; // #1E1E1E
const PANEL = [0x3a, 0x3a, 0x3a, 0xff]; // #3A3A3A
const MARK = [0x8a, 0x8a, 0x8a, 0xff]; // #8A8A8A
const TRANSPARENT = [0x00, 0x00, 0x00, 0x00];

function pointInRoundedRect(px, py, x0, y0, x1, y1, r) {
  if (px < x0 || px > x1 || py < y0 || py > y1) return false;
  const cx = Math.min(Math.max(px, x0 + r), x1 - r);
  const cy = Math.min(Math.max(py, y0 + r), y1 - r);
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= r * r;
}

function renderIcon(size) {
  const rgba = new Uint8Array(size * size * 4);
  const ss = 4; // supersampling factor for smooth edges
  const radius = size * 0.22;

  // Inner panel and mark rectangles, expressed as fractions of the size.
  const panel = {
    x0: size * 0.16,
    y0: size * 0.16,
    x1: size * 0.84,
    y1: size * 0.84,
    r: size * 0.12,
  };
  const mark = {
    x0: size * 0.32,
    y0: size * 0.32,
    x1: size * 0.68,
    y1: size * 0.68,
    r: size * 0.08,
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const counts = [0, 0, 0, 0]; // backdrop, panel, mark, outside
      for (let sy = 0; sy < ss; sy += 1) {
        for (let sx = 0; sx < ss; sx += 1) {
          const px = x + (sx + 0.5) / ss;
          const py = y + (sy + 0.5) / ss;
          if (!pointInRoundedRect(px, py, 0, 0, size, size, radius)) {
            counts[3] += 1;
          } else if (
            pointInRoundedRect(px, py, mark.x0, mark.y0, mark.x1, mark.y1, mark.r)
          ) {
            counts[2] += 1;
          } else if (
            pointInRoundedRect(
              px,
              py,
              panel.x0,
              panel.y0,
              panel.x1,
              panel.y1,
              panel.r,
            )
          ) {
            counts[1] += 1;
          } else {
            counts[0] += 1;
          }
        }
      }

      const total = ss * ss;
      const inside = total - counts[3];
      const mix = (a, b, ca, cb) => (a * ca + b * cb) / (ca + cb || 1);

      let r = mix(TRANSPARENT[0], BACKDROP[0], inside, counts[3]);
      let g = mix(TRANSPARENT[1], BACKDROP[1], inside, counts[3]);
      let b = mix(TRANSPARENT[2], BACKDROP[2], inside, counts[3]);

      if (counts[1] + counts[2] > 0) {
        const base = counts[1] + counts[2];
        r = (r * (total - base) + mix(PANEL[0], MARK[0], counts[2], counts[1]) * base) / total;
        g = (g * (total - base) + mix(PANEL[1], MARK[1], counts[2], counts[1]) * base) / total;
        b = (b * (total - base) + mix(PANEL[2], MARK[2], counts[2], counts[1]) * base) / total;
      }

      const alpha = Math.round((inside / total) * 255);
      const offset = (y * size + x) * 4;
      rgba[offset] = Math.round(r);
      rgba[offset + 1] = Math.round(g);
      rgba[offset + 2] = Math.round(b);
      rgba[offset + 3] = alpha;
    }
  }

  return rgba;
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const size of SIZES) {
    const file = path.join(OUT_DIR, `icon-${size}.png`);
    fs.writeFileSync(file, encodePng(size, size, renderIcon(size)));
    console.log(`wrote ${path.relative(ROOT, file)}`);
  }
}

// Only run when invoked directly, so importing this module never overwrites the
// committed icons as a side effect.
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath && invokedPath === fileURLToPath(import.meta.url)) {
  main();
}

export { main, renderIcon };
