"use strict";
// The only door between the web UI and the desktop shell. contextIsolation is on and nodeIntegration is off,
// so the page sees just this small, explicit API as window.desktopAPI.
const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("desktopAPI", {
  isDesktop: true,
  platform: process.platform,
  // Native file dialog. Resolves { ok, canceled? | path, name, size, duration, width, height, fps, hasAudio, url }.
  // `url` streams the file from disk into a <video> element, so nothing is loaded into browser memory.
  // Re-open a file the user opened earlier (used to restore a saved session without copying the video). Same result as selectVideoFile.
  openPath: (file) => ipcRenderer.invoke("desktop:open-path", file),
  selectVideoFile: () => ipcRenderer.invoke("desktop:select-video"),
  // Runs native FFmpeg. See electron/README.md for the options object. Resolves { ok, path, size, duration } | { ok:false, canceled? | error }.
  exportClipNative: (options) => ipcRenderer.invoke("desktop:export-clip", options),
  // Native folder picker for Batch Export. Resolves { ok, canceled? | path }. Pass the path back as options.outputDir.
  selectOutputFolder: () => ipcRenderer.invoke("desktop:select-folder"),
  cancelExport: () => ipcRenderer.invoke("desktop:cancel-export"),
  // callback({ percent, seconds, total, speed }) while an export runs. Returns a function that unsubscribes.
  onExportProgress: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, progress) => callback(progress);
    ipcRenderer.on("desktop:export-progress", handler);
    return () => ipcRenderer.removeListener("desktop:export-progress", handler);
  },
  // Small 16 kHz mono chunk (default 32 kbps MP3) for Gemini. Resolves { ok, mime, bytes, start, duration, data:Uint8Array }.
  extractAudioChunk: (options) => ipcRenderer.invoke("desktop:extract-audio", options),
  // Absolute path of a File from an <input> or drag-and-drop (also lets the app use that file for native export).
  getPathForFile: (file) => {
    try { const found = webUtils.getPathForFile(file); if (found) ipcRenderer.send("desktop:trust", found); return found || null; } catch { return null; }
  }
});
