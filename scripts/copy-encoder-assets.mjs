// Copies the optional FFmpeg WASM fallback (used only when the browser cannot encode MP4 itself)
// from node_modules into vendor/ffmpeg. Run after `npm install`: npm run build:encoders
// vendor/mp4-muxer.js is committed; vendor/ffmpeg is not (the wasm core is larger than Cloudflare's 25 MB asset limit).
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pairs = [
  ["node_modules/@ffmpeg/ffmpeg/dist/esm", "vendor/ffmpeg/esm"],
  ["node_modules/@ffmpeg/core/dist/esm", "vendor/ffmpeg/core/esm"],
];
for (const [from, to] of pairs) {
  const src = join(root, from);
  if (!existsSync(src)) { console.error(`Missing ${from}. Run npm install first.`); process.exit(1); }
  mkdirSync(join(root, to), { recursive: true });
  cpSync(src, join(root, to), { recursive: true });
  console.log(`copied ${from} -> ${to}`);
}
