# Derrick's Edits

A browser-based video review and clipping studio. All manual editing and video exports stay on this device.

The desktop editor uses a fixed-height studio layout with a tool rail, contextual drawer, large preview canvas, and docked multitrack timeline. On phones the editor is one screen with a bottom tab bar (see Phone layout below). Use Undo/Redo for recent cuts, markers, notes, manual annotations, and caption changes; zoom and snap controls help navigate the timeline. Space toggles playback, S splits at the playhead, M adds a marker, Ctrl+E opens Export, and the arrow keys step frames. Select a visible caption or track point to open its floating canvas controls. Ripple deletion is supported; turning Ripple off disables Delete because preserving empty timeline gaps is not supported. The Audio drawer can mix a local music file into preview and export, and the Color drawer applies brightness, contrast, and saturation to preview and rendered frames.

Import browser-supported long-form videos without an app-imposed duration cap. Use **Attach clips** to append more videos as hard cuts, then reorder or remove each source clip in the list. The timeline can still split and remove individual pieces; the remaining footage ripples together. Each source clip's audio is mixed locally and retained in joined exports. Captions and on-screen text can be manually timed on their source clip, with selectable small, medium, or large size and automatic, top, center, or bottom placement. They remain on-device and are burned into exports. Export ranges follow the edited sequence.

The fullscreen control expands the editing workspace, keeping the media/tools panels and timeline available alongside the preview.

Choose **Export** in the header to open the export settings. Its summary estimates output size and shows the selected duration, resolution, format, and In/Out range; **Preview selected edit** plays the chosen range in the dialog, including joined cuts and timed text, while **Review in workspace** preserves the full-size review preview. MP4 (H.264/AAC) is selected by default and uses browser WebCodecs; browsers without compatible H.264/AAC encoders use the local FFmpeg WASM fallback. The fallback downloads its encoder assets from the app host the first time, then the service worker caches them for offline use. **WebM · Fast** remains available. A cancellable progress indicator is shown while rendering. When rendering finishes, use **Save rendered clip** if the browser does not start the download automatically. Output can use the source aspect ratio or a 16:9, 9:16, 1:1, 4:3, or 21:9 frame, at source resolution or 720p, 1080p, 1440p, and 2160p. The aspect-ratio switcher below the preview mirrors the export frame; for 9:16, toggle the social safe-zone guide to see right-side app controls and the bottom caption area. With **Fill**, drag horizontally inside the crop frame to re-center the image; that crop position is used in the rendered export. **Fit** preserves the entire image with letterboxing/pillarboxing. The export includes annotations, timed text, color adjustments, source audio, and any selected local music track. Long or high-resolution renders can require substantial browser memory. Timeline ruler labels and total duration are shown in seconds.

Use **Long-form** to select a 16:9 widescreen export, or **Short-form** for vertical 9:16. There is no length limit on Short-form exports.

Optional clip suggestions support Google Gemini, OpenAI, Anthropic Claude, and OpenAI-compatible Chat Completions API endpoints. AI suggestions currently analyze one source clip at a time; remove other clips before running analysis. Load models using a provider-specific API key; for compatible providers, enter the API base URL. If a provider cannot list models, enter its model ID manually. Gemini receives the selected source video after confirmation. Other providers receive up to 32 JPEG frames sampled locally from that source clip, plus the prompt, only after confirmation; audio and the full video file are not sent by the app. The browser sends the key and request directly to that provider or endpoint; browser/CORS support and model vision capabilities vary. Keys remain in memory unless you choose to save them in this browser's local storage.

The Long-form/Short-form workflow is adapted from [VAR Studio](https://github.com/derrickirungu156-crypto/var-studios), while preserving the original editor's features.

## Features

- **Themes and settings** — the gear in the header opens Settings: Bright, Dark, Midnight or Match device, five accent colours, and a list of API keys saved on this device (each can be removed). `studio.css` is the single stylesheet the page loads. It is generated from `styles.css` and `polish.css` by `npm run build:themes`; rerun it after editing either source file.
- **Moving captions** — with the Select tool, drag any caption or title on the preview to place it exactly where you want (mouse or finger); it snaps to the centre line and the position is used in the export. Undo reverts a move, and choosing Auto/Top/Center/Bottom in the caption toolbar goes back to a preset.
- **Phone layout** — on phones the editor is a single screen: preview on top, a compact timeline under it, and the tool tabs in a bar at the bottom. Tapping a tab slides its panel up over the timeline (Done, Escape or tapping the tab again closes it), so the preview stays visible while you edit. In landscape the timeline moves beside the preview.
- **Left tool rail** — Media, Review, Text, Audio, Color, AI Shorts, Clips and Export. On phones it becomes the bottom tab bar (see Phone layout).
- **Audio** — original-video volume from 0 to 200% with a mute toggle; import MP3, WAV, M4A or AAC as a background track with its own volume and fade in/out; the music appears on an Audio timeline row that you can drag, trim at either edge, or delete. Playback and exports mix both tracks.
- **Framing** — 9:16 exports are exact 1080×1920 (or the chosen resolution) with square pixels. *Fit* shows the full frame on black, *Fit · blurred background* fills the bars with a blurred copy, *Fill* centre-crops without distorting. The Review preview uses the same crop as the export.
- **Export quality** — MP4 (H.264 High profile, AAC) is the default, with WebM as the fast option. Video bitrate scales with resolution (about 7 Mbps at 720p, 11 at 1080p, 26 at 4K, higher for 50/60 fps), keyframes land every 2 seconds, and the encoder prefers hardware acceleration where the browser has it. Rendering shows "Rendering frame X of Y (Z%)" and Cancel stops it straight away.
- **Clips** — a saved clip keeps its In/Out range, aspect ratio and framing, captions, audio settings and colour adjustments, plus a thumbnail. Clips are saved automatically when you use an AI Short or finish an export, or with **Save clip**. From the Clips tab you can rename a clip, open it in the timeline, preview it, export it, duplicate it or delete it. They are stored in this browser (IndexedDB) and need their source video loaded to be edited again.
- **Batch export** — tick clips (or export all), choose each clip's own settings or one shared preset, and they render one at a time, each downloading as `<clip title>-short.mp4`. A progress card shows the queue and the current clip; Cancel Batch keeps what has already downloaded.
- **Auto captions** — in the Text tab, **Auto-caption with Gemini** transcribes the speech and adds timed, editable captions (one line each, replaced if you run it again). It uses the Gemini key and model from AI Shorts and the same shrunk-preview upload, so the audio does go to Google; it asks before sending. Captions are burned into exports like any other.
- **Find moments** — in the AI tab, switch from *Shorts* to *Find moments* and describe what you are looking for ("when everyone laughs", "the product close-up"). It uses the same provider, key and privacy confirmation as Shorts (and reuses the Gemini upload, so repeat searches are quick), and returns up to 12 matches in time order with a thumbnail, range and reason. For each moment you can **Play** it (stops at its end), trim the start or end by 0.5 s or to the playhead, **Use range** (sets the export In/Out and saves it to Clips), **Add text** (puts its title on screen over the moment) and **Attach** it, which drops a marker on the timeline. **Keep only attached** cuts the timeline down to the attached moments; Undo restores the full video. Search works on one source clip at a time, like Shorts.
- **AI edit commands** — in the AI tab, choose *Edit* and type what you want changed ("add the title Day 1 for the first 3 seconds", "caption the last 5 seconds with Subscribe for more", "move that title to 5 seconds", "delete the caption", "caption the speech", or "add each moment's title as text" after a Find moments search). The AI can only return a short list of allowed actions: add, change or delete on-screen text and captions, and start the Gemini speech captions. The app checks every action (text length, times inside the video, size and placement values) and skips anything else, listing what it did and skipped. Only your command plus a short list of existing text and moments is sent to the provider; the video is not. One Undo reverts the whole command. Speech captions need Google Gemini.
- **Gemini upload** — videos over 15 MB are first shrunk on-device to a small preview (640×360, 3 fps, mono audio) with the same length, so clip times still match your full video. The upload is chunked and resumable with a live progress bar, time-left estimate, Cancel and Retry. The uploaded file's address is remembered for up to 48 hours so new prompts do not upload again; use **Remove uploaded copy from Gemini** to delete it earlier.

## Desktop app

`npm run electron:dev` opens the editor in an Electron window; `npm run electron:build` makes an installer (`.exe`, `.dmg` or `.AppImage`, built on the matching OS) with FFmpeg bundled. The desktop shell exposes `window.desktopAPI` for native file picking, native FFmpeg export with progress and cancel, and small audio chunks for Gemini. Details are in `electron/README.md`; the hosted website is unchanged.

In the desktop app the editor uses native FFmpeg automatically for MP4 export, Batch Export (pick one folder) and audio-only Gemini uploads for videos over an hour (32 kbps mono, 60-minute parts). The browser version is unchanged.

## Run locally

From a terminal in this folder (Windows, macOS or Linux), install and build the local encoder assets before serving or deploying:

```sh
npm install
npm run build:encoders
npm start
```

`npm start` runs `scripts/serve.mjs`, a dependency-free static server with HTTP Range support (so large videos can seek). Set `PORT` to change the port. The old Windows-only `serve.ps1` still works.

Open [http://127.0.0.1:4173/](http://127.0.0.1:4173/). Serving over localhost enables the offline app shell and browser APIs that are restricted on `file://` pages.

## Files

- `index.html` — app shell and accessible editor layout
- `styles.css` — source: base (Bright) editor styles
- `polish.css` — source: hand-written layout and theme-aware polish
- `studio.css` — generated by `npm run build:themes` from the two files above, plus the Dark, Midnight and accent colour variants; this is the file the page loads, so do not edit it by hand
- `app.js` — local playback, split/ripple editing, captions, annotations, export, and optional multi-provider AI integration
- `vendor/` — generated local MP4 muxer and lazy-loaded FFmpeg WASM fallback assets
- `scripts/` — script that copies/builds the pinned local encoder assets
- `service-worker.js` — caches the app shell and encoder assets after they are first requested; imported videos and AI requests are not cached
- `manifest.webmanifest` and `favicon.svg` — install metadata and app icon
- `timeline.js` — pure timeline maths (sequence/source time mapping), shared by the app and the unit tests
- `scripts/serve.mjs` — cross-platform local static server (`npm start`); `serve.ps1` is the older Windows-only equivalent
- `wrangler.jsonc` and `.assetsignore` — Cloudflare Workers static-assets deploy config
- `LICENSE` and `THIRD_PARTY_NOTICES.txt` — MIT licence for this project and notices for bundled components
- `electron/` — desktop app (main process, preload bridge, native FFmpeg helpers); has its own `package.json`
- `scripts/stage-desktop.mjs` — copies the web files into `electron/app` for packaging
- `test/` — unit tests (`npm test`); CI runs them with a syntax check on every push and pull request

Encoder dependencies are pinned in `package.json`; generated runtime files are served locally and do not send video to a server. The FFmpeg WASM core is GPL-2.0-or-later; its license and source reference are recorded in `THIRD_PARTY_NOTICES.txt`. Preserve the notices and ensure source availability when distributing the fallback runtime. Manual video work stays in the browser. AI requests go directly from the browser to the selected provider only when you explicitly run and confirm analysis. The API key is stored in this browser's local storage only if you choose to save it.

For production, run the two setup commands above and deploy the resulting static files to an HTTPS host. Bump `CACHE_NAME` in `service-worker.js` when publishing changes so installed clients receive a fresh app shell.
On Cloudflare Workers, connect the repository, set the build command to `npm run build:encoders` (the MP4 muxer is committed, so this can also be skipped), and deploy from `main`. The FFmpeg WASM core is larger than the Workers asset limit, so the hosted site relies on the browser's built-in encoders; browsers without H.264/AAC encoding (for example Chrome on Linux) export WebM.


## Licence

Derrick's Edits is released under the MIT License (see `LICENSE`). Third-party components and their licences are listed in `THIRD_PARTY_NOTICES.txt`.
