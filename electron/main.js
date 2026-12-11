"use strict";
// Electron main process for Derrick's Edits. The web UI is served unchanged from a local http server (a secure
// context, so WebCodecs and the service worker work exactly like in the browser). Heavy work (FFmpeg) happens here.
const { app, BrowserWindow, dialog, ipcMain, shell, session, powerSaveBlocker, Menu, protocol } = require("electron");
const { Readable } = require("node:stream");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const ff = require("./ffmpeg");

const isDev = process.argv.includes("--dev") || process.env.ELECTRON_DEV === "1";
const binaries = ff.resolveBinaries();
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".png": "image/png",
  ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime",
  ".webm": "video/webm", ".mkv": "video/x-matroska", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg"
};

// Web files: electron/app (staged by `npm run electron:build`) when present, otherwise the repo root (development).
function webRoot() {
  const staged = path.join(__dirname, "app");
  return fs.existsSync(path.join(staged, "index.html")) ? staged : path.resolve(__dirname, "..");
}

function sendFile(req, res, file, extraHeaders = {}) {
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) { res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found"); return; }
    const headers = { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Accept-Ranges": "bytes", "Cache-Control": "no-cache", ...extraHeaders };
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : stat.size - Number(range[2]);
      let end = range[1] && range[2] ? Number(range[2]) : stat.size - 1;
      start = Math.max(0, start); end = Math.min(end, stat.size - 1);
      if (start > end || start >= stat.size) { res.writeHead(416, { "Content-Range": `bytes */${stat.size}` }).end(); return; }
      res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": end - start + 1 });
      if (req.method === "HEAD") { res.end(); return; }
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, "Content-Length": stat.size });
    if (req.method === "HEAD") { res.end(); return; }
    fs.createReadStream(file).pipe(res);
  });
}

// Files the user picked (dialog or drag-and-drop) are streamed to the <video> element from disk by token,
// so a multi-GB source never has to be loaded into the page's memory.
const localTokens = new Map();
const trustedFiles = new Set();
// Files the user opened before are remembered on disk, so a saved session can re-open its video from the original location
// (nothing else can be opened by path from the page).
let recentFiles = null;
const recentFilePath = () => path.join(app.getPath("userData"), "recent-files.json");
function recents() {
  if (!recentFiles) { try { recentFiles = new Set(JSON.parse(fs.readFileSync(recentFilePath(), "utf8")).filter((p) => typeof p === "string")); } catch { recentFiles = new Set(); } }
  return recentFiles;
}
function rememberFile(file) {
  const set = recents(); set.delete(file); set.add(file);
  while (set.size > 200) set.delete(set.values().next().value);
  try { fs.writeFileSync(recentFilePath(), JSON.stringify([...set])); } catch { /* best effort */ }
}
function trustFile(file) { ff.assertMediaFile(file); const resolved = path.resolve(file); trustedFiles.add(resolved); rememberFile(resolved); }
function tokenFor(file) {
  for (const [token, known] of localTokens) if (known === file) return token;
  const token = crypto.randomBytes(16).toString("hex");
  localTokens.set(token, file);
  return token;
}

// media:// streams a file the user picked straight from disk (Windows paths such as C:\\Users\\...\\stream.mp4 included) with
// HTTP Range support, so a <video> can scrub an 8-hour VOD instantly without file:// restrictions or loading it into RAM.
// URLs look like media://local/<token>/<name>; the token (not a path) is what authorises the read, so the page cannot ask for
// arbitrary files. Must be registered as privileged before the app is ready.
protocol.registerSchemesAsPrivileged([{ scheme: "media", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true, corsEnabled: true } }]);

function mediaResponse(request) {
  const deny = (status) => new Response(null, { status });
  let url;
  try { url = new URL(request.url); } catch { return deny(400); }
  const match = /^\/([0-9a-f]{32})(?:\/|$)/.exec(url.pathname);
  const file = match && localTokens.get(match[1]);
  if (!file) return deny(404);
  let stat;
  try { stat = fs.statSync(file); } catch { return deny(404); }
  if (!stat.isFile()) return deny(404);
  const headers = { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-cache" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") || "");
  let start = 0, end = stat.size - 1, status = 200;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : stat.size - Number(range[2]);
    end = range[1] && range[2] ? Number(range[2]) : stat.size - 1;
    start = Math.max(0, start); end = Math.min(end, stat.size - 1);
    if (start > end || start >= stat.size) return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${stat.size}` } });
    status = 206; headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
  }
  headers["Content-Length"] = String(stat.size ? end - start + 1 : 0);
  if (request.method === "HEAD" || !stat.size) return new Response(null, { status, headers });
  return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status, headers });
}

function startServer() {
  const root = webRoot();
  const server = http.createServer((req, res) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname); } catch { res.writeHead(400).end("Bad request"); return; }
    const local = /^\/__local\/([0-9a-f]{32})\//.exec(pathname);
    if (local) { const file = localTokens.get(local[1]); if (!file) { res.writeHead(404).end("Not found"); return; } sendFile(req, res, file); return; }
    if (pathname.endsWith("/")) pathname += "index.html";
    const file = path.resolve(root, "." + pathname);
    if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403).end("Forbidden"); return; }
    if (path.relative(root, file).split(path.sep).some((part) => part === ".git" || part === "node_modules")) { res.writeHead(404).end("Not found"); return; }
    sendFile(req, res, file);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

let mainWindow = null, origin = "", activeExport = null;
const allowedOutputDirs = new Set();

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600, backgroundColor: "#121316", title: "Derrick's Edits", autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  mainWindow.loadURL(origin + "/");
  mainWindow.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); return { action: "deny" }; });
  mainWindow.webContents.on("will-navigate", (event, url) => { if (!url.startsWith(origin)) { event.preventDefault(); if (/^https:\/\//i.test(url)) shell.openExternal(url); } });
  if (isDev) mainWindow.webContents.openDevTools({ mode: "detach" });
  mainWindow.on("closed", () => { if (activeExport) activeExport.cancel(); mainWindow = null; });
}

function ok(extra) { return { ok: true, ...extra }; }
function fail(error) { return { ok: false, error: error && error.message ? error.message : String(error) }; }
function requireTrusted(file) {
  if (typeof file !== "string" || !trustedFiles.has(path.resolve(file))) throw new Error("That file was not chosen in this app. Pick it with the file dialog or drag it into the window.");
  ff.assertMediaFile(file);
}

async function describeFile(file) {
  const info = await ff.probeMedia(binaries.ffprobe, file), token = tokenFor(file), name = encodeURIComponent(info.name);
  // url: media:// stream for the <video> element; httpUrl: same bytes over the local http server (same origin as the page).
  return { ...info, type: MIME[path.extname(file).toLowerCase()] || "video/mp4", mtime: fs.statSync(file).mtimeMs, url: `media://local/${token}/${name}`, httpUrl: `${origin}/__local/${token}/${name}` };
}

function registerIpc() {
  ipcMain.on("desktop:trust", (_event, file) => { try { trustFile(file); } catch { /* ignore invalid paths */ } });

  ipcMain.handle("desktop:select-video", async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: "Choose a video", properties: ["openFile"],
        filters: [{ name: "Video", extensions: ["mp4", "m4v", "mov", "mkv", "webm", "avi", "wmv", "flv", "ts", "mts", "m2ts", "3gp", "mpg", "mpeg"] }, { name: "All files", extensions: ["*"] }]
      });
      if (result.canceled || !result.filePaths[0]) return { ok: true, canceled: true };
      const file = result.filePaths[0];
      trustFile(file);
      return ok(await describeFile(file));
    } catch (error) { return fail(error); }
  });

  // Re-open a file from a saved session. Only paths the user opened before are accepted.
  ipcMain.handle("desktop:open-path", async (_event, file) => {
    try {
      if (typeof file !== "string" || !path.isAbsolute(file) || !recents().has(path.resolve(file))) throw new Error("This file was not opened in this app before.");
      trustFile(file);
      return ok(await describeFile(file));
    } catch (error) { return fail(error); }
  });

  ipcMain.handle("desktop:export-clip", async (_event, options) => {
    if (activeExport) return fail("An export is already running.");
    let blocker = null;
    try {
      if (!options || !Array.isArray(options.inputs) || !options.inputs.length) throw new Error("No clips to export.");
      options.inputs.forEach((input) => requireTrusted(input && input.path));
      if (options.music && options.music.path) requireTrusted(options.music.path);
      let outputPath = options.outputPath;
      if (!outputPath && options.outputDir) {
        // Batch export: the folder was picked once with desktop:select-folder; each file is named and de-duplicated here.
        const dir = path.resolve(String(options.outputDir));
        if (!allowedOutputDirs.has(dir)) throw new Error("Choose the export folder first.");
        const base = String(options.fileName || options.suggestedName || "clip").replace(/\.mp4$/i, "").replace(/[^\w .-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "clip";
        let candidate = path.join(dir, base + ".mp4"), n = 2;
        while (fs.existsSync(candidate)) candidate = path.join(dir, `${base}-${n++}.mp4`);
        outputPath = candidate;
      }
      if (outputPath) {
        if (typeof outputPath !== "string" || !path.isAbsolute(outputPath) || path.extname(outputPath).toLowerCase() !== ".mp4" || !allowedOutputDirs.has(path.dirname(outputPath)))
          throw new Error("Choose where to save the export first.");
      } else {
        const suggested = String(options.suggestedName || "clip").replace(/[^\w .-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "clip";
        const dir = [...allowedOutputDirs].pop() || app.getPath("videos");
        const choice = await dialog.showSaveDialog(mainWindow, { title: "Save exported clip", defaultPath: path.join(dir, suggested.endsWith(".mp4") ? suggested : suggested + ".mp4"), filters: [{ name: "MP4 video", extensions: ["mp4"] }] });
        if (choice.canceled || !choice.filePath) return { ok: false, canceled: true };
        outputPath = choice.filePath.toLowerCase().endsWith(".mp4") ? choice.filePath : choice.filePath + ".mp4";
        allowedOutputDirs.add(path.dirname(outputPath));
      }
      blocker = powerSaveBlocker.start("prevent-app-suspension");
      const send = (progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) { mainWindow.webContents.send("desktop:export-progress", progress); mainWindow.setProgressBar(Math.min(1, progress.percent / 100)); }
      };
      const result = await ff.exportClip({ binaries, options, outputPath, onProgress: send, onSpawn: (handle) => { activeExport = handle; }, fontName: process.platform === "darwin" ? "Helvetica" : "Arial" });
      return result;
    } catch (error) { return fail(error); }
    finally {
      activeExport = null;
      if (blocker !== null) powerSaveBlocker.stop(blocker);
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setProgressBar(-1);
    }
  });

  ipcMain.handle("desktop:select-folder", async () => {
    try {
      const result = await dialog.showOpenDialog(mainWindow, { title: "Choose a folder for the exported clips", properties: ["openDirectory", "createDirectory"], defaultPath: [...allowedOutputDirs].pop() || app.getPath("videos") });
      if (result.canceled || !result.filePaths[0]) return { ok: true, canceled: true };
      const dir = path.resolve(result.filePaths[0]);
      allowedOutputDirs.add(dir);
      return ok({ path: dir });
    } catch (error) { return fail(error); }
  });

  ipcMain.handle("desktop:cancel-export", () => { if (activeExport) { activeExport.cancel(); return ok({ canceled: true }); } return ok({ canceled: false }); });

  ipcMain.handle("desktop:extract-audio", async (_event, options) => {
    try {
      if (!options) throw new Error("Missing options.");
      requireTrusted(options.path);
      return await ff.extractAudioChunk({ binaries, input: options.path, start: options.start, duration: options.duration, format: options.format === "aac" ? "aac" : "mp3", bitrate: Number(options.bitrate) || 32000, returnData: options.returnData !== false });
    } catch (error) { return fail(error); }
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on("second-instance", () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });
  app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    if (isDev) await session.defaultSession.clearCache();
    const started = await startServer();
    origin = started.origin;
    protocol.handle("media", mediaResponse);
    registerIpc();
    // Find the best H.264 encoder (Windows: NVIDIA NVENC, AMD AMF, Intel QuickSync, else libx264) in the background so the first export is not delayed.
    ff.detectEncoder(binaries.ffmpeg).then((name) => { console.log(`[derricks-edits] video encoder: ${name}`); }).catch(() => {});
    if (!isDev) Menu.setApplicationMenu(null);
    createWindow();
    app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
    app.on("before-quit", () => started.server.close());
  });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
}
