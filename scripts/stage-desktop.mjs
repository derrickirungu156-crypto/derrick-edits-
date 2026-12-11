#!/usr/bin/env node
// Copies the web app into electron/app so electron-builder can package it (the web files stay untouched).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, "electron", "app");
const files = ["index.html", "app.js", "timeline.js", "studio.css", "service-worker.js", "manifest.webmanifest", "favicon.svg", "LICENSE", "THIRD_PARTY_NOTICES.txt", "vendor/mp4-muxer.js"];

fs.rmSync(target, { recursive: true, force: true });
for (const file of files) {
  const from = path.join(root, file);
  if (!fs.existsSync(from)) { console.error(`Missing ${file}. Run "npm run build:themes" / "npm run build:encoders" first if it is generated.`); process.exit(1); }
  fs.mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
  fs.copyFileSync(from, path.join(target, file));
}
console.log(`Staged ${files.length} files in electron/app (the WebAssembly FFmpeg fallback is left out: the desktop app uses native FFmpeg).`);
