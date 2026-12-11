# Desktop app (Electron)

The desktop build runs the unchanged web UI in an Electron window and adds a small native bridge, `window.desktopAPI`, so heavy work (export, audio extraction) is done by a bundled native FFmpeg instead of the browser tab. The web version on Cloudflare is not affected: this folder has its own `package.json` and is excluded from the hosted site.

## Commands (run from the repository root)

| Command | What it does |
| --- | --- |
| `npm run electron:dev` | Installs the desktop dependencies once, then opens the app with DevTools. It serves the repository root itself, so edits to `app.js` or `studio.css` show up on reload (Ctrl+R). |
| `npm run electron:build` | Copies the web files into `electron/app`, then builds an installer into `release/`: `.exe` (NSIS) on Windows, `.dmg` on macOS, `.AppImage` on Linux. |

Build each installer on its own operating system: `ffmpeg-static` downloads the binary for the machine it is installed on, so a Windows build must be made on Windows, and so on. FFmpeg is kept outside the asar archive (`asarUnpack`) so it can run. Installers are unsigned, so Windows SmartScreen and macOS Gatekeeper will warn the first time you open one.

## `window.desktopAPI`

| Method | Result |
| --- | --- |
| `selectVideoFile()` | Opens the native file dialog. `{ ok, canceled }` or `{ ok, path, name, size, duration, width, height, fps, hasAudio, url }`. `url` streams the file from disk into a `<video>` element (HTTP range requests), so the file is never loaded into browser memory. |
| `exportClipNative(options)` | Runs FFmpeg in the main process and asks where to save (native dialog). `{ ok, path, size, duration, width, height }`, or `{ ok:false, canceled }`, or `{ ok:false, error }`. |
| `cancelExport()` | Kills the running FFmpeg process and removes the partial file. |
| `onExportProgress(cb)` | `cb({ percent, seconds, total, speed })`, read from FFmpeg's stderr while it renders. Returns an unsubscribe function. |
| `extractAudioChunk({ path, start, duration, format, bitrate })` | 16 kHz mono audio, 32 kbps MP3 by default (`format: "aac"` for M4A). `{ ok, mime, bytes, data: Uint8Array }`; set `returnData:false` to get a temporary file `path` instead. |
| `getPathForFile(file)` | Absolute path of a `File` from an `<input>` or a drop, and allows it for native export. |

Only files chosen through the dialog or `getPathForFile` can be read, output goes through the save dialog, and the page has no Node access (`contextIsolation: true`, `nodeIntegration: false`, sandboxed renderer).

### Export options

```js
{
  inputs: [{ path, start, end }],           // pieces in order; seconds inside each source file
  width, height,                            // output size (rounded to even numbers)
  fit: "fit" | "fill" | "blur",             // letterbox, centre-crop, or blurred background
  cropOffsetX: -1..1,                       // horizontal crop position for "fill"
  fps, videoBitrate, audioBitrate,          // bits per second
  sourceVolume: 0..2, sourceMuted,
  music: { path, start, offset, duration, volume, fadeIn, fadeOut },
  color: { brightness, contrast, saturation },   // percent, 100 = unchanged
  texts: [{ text, start, end, size, kind, position, x, y }],   // start/end on the edited timeline; x,y 0..1 for dragged captions
  encoder: "auto" | "software",             // "auto" tries a hardware H.264 encoder first and falls back to libx264
  suggestedName                             // default file name in the save dialog
}
```

Captions are rendered by FFmpeg from a generated ASS file (Arial on Windows/Linux, Helvetica on macOS), so a system font must be present.

## Status

The bridge, FFmpeg module and packaging are tested (`npm test` runs the FFmpeg tests when FFmpeg is available; the app was also launched and driven through the bridge in a virtual display, unpacked and packaged). The web UI now uses the bridge automatically inside the desktop app: **Export MP4** and **Batch Export** run native FFmpeg (a Save dialog for one clip, one folder picker for a batch; live 0-100% progress; Cancel stops FFmpeg), and **AI Shorts / Auto-caption** extract a 32 kbps mono MP3 natively (60-minute parts for long videos), upload only that audio to Gemini and delete it afterwards. The editor falls back to the browser encoder when a file has no known path (for example a restored autosave), when tracking marks are in the range, or if native export fails. Also exposed: `selectOutputFolder()`.

## Windows notes

- **media:// player URL**: `selectVideoFile()` returns `url` as `media://local/<token>/<name>`, streamed from disk with HTTP Range support, so huge files (8-hour VODs) scrub instantly and never load into RAM. The token, not a path, authorises the read. Set `crossOrigin="anonymous"` on a `<video>` that is drawn to a canvas. `httpUrl` is the same file over the local http server.
- **Encoder order**: at startup the app reads `ffmpeg -encoders` and test-encodes in this order on Windows: `h264_nvenc` (NVIDIA), `h264_amf` (AMD), `h264_qsv` (Intel), then `libx264 -preset fast -crf 18`. A GPU encode that fails mid-export is retried on the CPU. Every MP4 is `yuv420p` with `+faststart`.
- **Installer**: `npm run electron:build` on Windows makes an NSIS installer (`public/icon.ico`). `ffmpeg.exe` and `ffprobe.exe` are unpacked from the asar (`asarUnpack`) and resolved from `app.asar.unpacked`.
- **Autosave**: in the desktop app a saved session keeps only the video's path (no multi-gigabyte copy in browser storage). On restore the video is re-opened from disk through `desktopAPI.openPath(path)` (only files opened in this app before are accepted) and streamed via `media://`. If the file was moved or deleted, the app says so.
- **Signing**: the GitHub workflow `desktop-windows.yml` signs the installer when the repository secrets `WIN_CSC_LINK` and `WIN_CSC_KEY_PASSWORD` (a code-signing certificate) are set; without them the installer is unsigned and Windows SmartScreen shows a warning.
