"use strict";
// Native FFmpeg helpers for the desktop app. Pure Node (no Electron imports) so they can be unit-tested.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MEDIA_EXTENSIONS = new Set([".mp4", ".m4v", ".mov", ".mkv", ".webm", ".avi", ".wmv", ".flv", ".ts", ".mts", ".m2ts", ".3gp", ".mpg", ".mpeg", ".mp3", ".m4a", ".aac", ".wav", ".flac", ".ogg", ".opus"]);
const SIZE_FACTORS = { small: 0.75, medium: 1, large: 1.35 };


// app.asar -> app.asar.unpacked so ffmpeg.exe / ffprobe.exe run from the installed program folder (an .exe cannot run from inside an asar).
// If the unpacked copy is missing for any reason the original path is tried before falling back to PATH.
function existingBinary(file) {
  if (!file) return null;
  const unpacked = file.replace("app.asar", "app.asar.unpacked");
  if (fs.existsSync(unpacked)) return unpacked;
  return fs.existsSync(file) ? file : null;
}
function resolveBinaries() {
  let ffmpeg = process.env.FFMPEG_PATH || null, ffprobe = process.env.FFPROBE_PATH || null;
  if (!ffmpeg) { try { ffmpeg = existingBinary(require("ffmpeg-static")); } catch { /* fall back to PATH */ } }
  if (!ffprobe) { try { ffprobe = existingBinary(require("ffprobe-static").path); } catch { /* fall back to PATH */ } }
  return { ffmpeg: ffmpeg || "ffmpeg", ffprobe: ffprobe || "ffprobe" };
}

function num(value, fallback, min, max) {
  let n = Number(value);
  if (!Number.isFinite(n)) n = fallback;
  return Math.min(max, Math.max(min, n));
}
const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const sec = (n) => Number(n).toFixed(3);

function assertMediaFile(file) {
  if (typeof file !== "string" || !path.isAbsolute(file)) throw new Error("Media paths must be absolute.");
  if (!MEDIA_EXTENSIONS.has(path.extname(file).toLowerCase())) throw new Error(`Unsupported media type: ${path.extname(file) || "(none)"}`);
  let stat;
  try { stat = fs.statSync(file); } catch { throw new Error(`File not found: ${file}`); }
  if (!stat.isFile()) throw new Error(`Not a file: ${file}`);
  return stat;
}

function runCapture(command, args, { timeoutMs = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    let out = "", err = "", done = false;
    const child = spawn(command, args, { windowsHide: true });
    const timer = setTimeout(() => { if (!done) { child.kill("SIGKILL"); reject(new Error(`${path.basename(command)} timed out`)); } }, timeoutMs);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err = (err + d).slice(-4000); });
    child.on("error", (e) => { done = true; clearTimeout(timer); reject(e); });
    child.on("close", (code) => { done = true; clearTimeout(timer); code === 0 ? resolve(out) : reject(new Error(err.trim().split(/\r?\n/).pop() || `${path.basename(command)} exited with ${code}`)); });
  });
}

async function probeMedia(ffprobe, file) {
  assertMediaFile(file);
  const json = JSON.parse(await runCapture(ffprobe, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file]));
  const video = (json.streams || []).find((s) => s.codec_type === "video" && !(s.disposition && s.disposition.attached_pic));
  const audio = (json.streams || []).find((s) => s.codec_type === "audio");
  const [fn, fd] = String((video && (video.avg_frame_rate || video.r_frame_rate)) || "0/1").split("/").map(Number);
  const fps = fd ? fn / fd : 0;
  const duration = Number((json.format && json.format.duration) || (video && video.duration) || (audio && audio.duration) || 0);
  return {
    path: file, name: path.basename(file), size: Number((json.format && json.format.size) || fs.statSync(file).size), duration,
    width: video ? video.width : 0, height: video ? video.height : 0, fps: fps > 0 && fps < 241 ? fps : 0,
    hasVideo: Boolean(video), hasAudio: Boolean(audio), videoCodec: video ? video.codec_name : null
  };
}

// ---- caption rendering via an ASS file (supports exact x/y placement and an opaque dark box like the editor) ----
function assTime(t) {
  const cs = Math.max(0, Math.round(t * 100)), h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
}
const assEscape = (text) => String(text).replace(/\\/g, "＼").replace(/[{}]/g, "").replace(/\r?\n/g, "\\N");

function buildAss(texts, W, H, contentRect, fillMode, fontName) {
  const lines = ["[Script Info]", "ScriptType: v4.00+", `PlayResX: ${W}`, `PlayResY: ${H}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]", "Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding",
    `Style: Default,${fontName},48,&H00FFFFFF,&H00FFFFFF,&H38000000,&H38000000,-1,0,0,0,100,100,0,0,3,${Math.max(6, Math.round(H * 0.008))},0,2,${Math.round(W * 0.07)},${Math.round(W * 0.07)},20,1`, "",
    "[Events]", "Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text"];
  const area = fillMode ? { left: 0, top: 0, width: W, height: H } : contentRect;
  const refHeight = fillMode ? H : contentRect.height;
  for (const item of texts) {
    if (!item || !String(item.text || "").trim()) continue;
    const start = num(item.start, 0, 0, 1e7), end = num(item.end, start + 1, start + 0.05, 1e7);
    const factor = SIZE_FACTORS[item.size] || 1, caption = item.kind === "caption";
    const fontSize = Math.max(18, Math.min(64, refHeight * (caption ? 0.045 : 0.065))) * factor;
    const preset = item.position && item.position !== "auto" ? item.position : caption ? "bottom" : "top";
    const margin = refHeight * 0.055, top = fillMode ? 0 : contentRect.top, bottom = top + refHeight;
    let tag;
    if (Number.isFinite(item.x) && Number.isFinite(item.y)) {
      tag = `{\\an5\\pos(${Math.round(area.left + item.x * area.width)},${Math.round(area.top + item.y * area.height)})\\fs${fontSize.toFixed(1)}}`;
    } else if (preset === "center") tag = `{\\an5\\pos(${Math.round(W / 2)},${Math.round(top + refHeight / 2)})\\fs${fontSize.toFixed(1)}}`;
    else if (preset === "top") tag = `{\\an8\\pos(${Math.round(W / 2)},${Math.round(top + margin)})\\fs${fontSize.toFixed(1)}}`;
    else tag = `{\\an2\\pos(${Math.round(W / 2)},${Math.round(bottom - margin)})\\fs${fontSize.toFixed(1)}}`;
    lines.push(`Dialogue: 0,${assTime(start)},${assTime(end)},Default,,0,0,0,,${tag}${assEscape(item.text)}`);
  }
  return lines.join("\n") + "\n";
}

// ---- export plan -------------------------------------------------------------------------------------
// options: { inputs:[{path,start,end}], width,height, fit:'fit'|'fill'|'blur', cropOffsetX:-1..1, fps, videoBitrate, audioBitrate,
//   sourceVolume:0..2, sourceMuted, music:{path,start,offset,duration,volume,fadeIn,fadeOut}, color:{brightness,contrast,saturation} (percent, 100 = neutral),
//   texts:[{text,start,end,size,kind,position,x,y}] (start/end are positions in the edited sequence, in seconds), encoder:'auto'|'software' }
function buildExportPlan(options, probes, { encoder = "libx264", fontName = "Arial", musicProbe = null } = {}) {
  if (!options || !Array.isArray(options.inputs) || !options.inputs.length) throw new Error("No clips to export.");
  if (options.inputs.length > 200) throw new Error("Too many pieces in one export.");
  const pieces = options.inputs.map((input, i) => {
    const probe = probes[i];
    if (!probe || !probe.hasVideo) throw new Error(`No video stream in ${path.basename(input.path || "input")}.`);
    const start = num(input.start, 0, 0, probe.duration || 1e7);
    const end = num(input.end, probe.duration, start + 0.04, Math.max(start + 0.04, probe.duration || 1e7));
    return { path: input.path, start, duration: end - start, probe };
  });
  const total = pieces.reduce((sum, p) => sum + p.duration, 0);
  const W = even(num(options.width, pieces[0].probe.width, 16, 7680)), H = even(num(options.height, pieces[0].probe.height, 16, 7680));
  const fit = ["fit", "fill", "blur"].includes(options.fit) ? options.fit : "fit";
  const fps = num(options.fps, pieces[0].probe.fps || 30, 1, 120), offsetX = num(options.cropOffsetX, 0, -1, 1);
  const bitrate = Math.round(num(options.videoBitrate, 11e6, 5e5, 2e8)), audioBitrate = Math.round(num(options.audioBitrate, 192e3, 32e3, 512e3));
  const args = ["-hide_banner", "-y", "-nostdin"];
  for (const p of pieces) args.push("-ss", sec(p.start), "-t", sec(p.duration), "-i", p.path);
  const music = options.music && options.music.path ? options.music : null;
  if (music) args.push("-ss", sec(num(music.start, 0, 0, 1e7)), "-i", music.path);

  const f = [], vl = [], al = [];
  pieces.forEach((p, i) => {
    const sar = "setsar=1,format=yuv420p";
    let geometry;
    if (fit === "fill") geometry = `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H}:(iw-ow)/2*(1+${offsetX.toFixed(4)}):(ih-oh)/2`;
    else if (fit === "blur") geometry = null;
    else geometry = `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black`;
    if (geometry) f.push(`[${i}:v:0]setpts=PTS-STARTPTS,fps=${fps},${geometry},${sar}[v${i}]`);
    else f.push(`[${i}:v:0]setpts=PTS-STARTPTS,fps=${fps},split[bg${i}][fg${i}]`,
      `[bg${i}]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},gblur=sigma=30[bgb${i}]`,
      `[fg${i}]scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos[fgs${i}]`,
      `[bgb${i}][fgs${i}]overlay=(W-w)/2:(H-h)/2,${sar}[v${i}]`);
    if (p.probe.hasAudio) f.push(`[${i}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`);
    else f.push(`anullsrc=r=48000:cl=stereo,atrim=0:${sec(p.duration)},asetpts=PTS-STARTPTS[a${i}]`);
    vl.push(`[v${i}]`); al.push(`[a${i}]`);
  });
  f.push(`${pieces.map((_, i) => `${vl[i]}${al[i]}`).join("")}concat=n=${pieces.length}:v=1:a=1[vc][ac]`);

  let vlast = "vc";
  const color = options.color || {};
  const brightness = num(color.brightness, 100, 0, 300) / 100, contrast = num(color.contrast, 100, 0, 300) / 100, saturation = num(color.saturation, 100, 0, 300) / 100;
  const colorFilters = [];
  if (Math.abs(brightness - 1) > 0.001) colorFilters.push(`lutrgb=r='clip(val*${brightness.toFixed(4)},0,maxval)':g='clip(val*${brightness.toFixed(4)},0,maxval)':b='clip(val*${brightness.toFixed(4)},0,maxval)'`);
  if (Math.abs(contrast - 1) > 0.001 || Math.abs(saturation - 1) > 0.001) colorFilters.push(`eq=contrast=${contrast.toFixed(4)}:saturation=${saturation.toFixed(4)}`);
  if (colorFilters.length) { f.push(`[${vlast}]${colorFilters.join(",")}[vcol]`); vlast = "vcol"; }

  let assText = null;
  const texts = Array.isArray(options.texts) ? options.texts.slice(0, 2000) : [];
  if (texts.length) {
    const p0 = pieces[0].probe, scale = Math.min(W / p0.width, H / p0.height);
    const cw = p0.width * scale, ch = p0.height * scale;
    const contentRect = fit === "fill" ? { left: 0, top: 0, width: W, height: H } : { left: (W - cw) / 2, top: (H - ch) / 2, width: cw, height: ch };
    assText = buildAss(texts, W, H, contentRect, fit === "fill", fontName);
    f.push(`[${vlast}]ass=captions.ass[vtxt]`); vlast = "vtxt";
  }
  f.push(`[${vlast}]null[vout]`);

  const volume = options.sourceMuted ? 0 : num(options.sourceVolume, 1, 0, 2);
  f.push(`[ac]volume=${volume.toFixed(4)}[am]`);
  if (music) {
    const mi = pieces.length, mvol = num(music.volume, 0.5, 0, 2), offset = num(music.offset, 0, 0, total);
    const mdur = Math.max(0.1, Math.min(num(music.duration, total - offset, 0.1, 1e5), total - offset));
    const fi = Math.min(num(music.fadeIn, 0, 0, 60), mdur), fo = Math.min(num(music.fadeOut, 0, 0, 60), mdur);
    const chain = [`[${mi}:a:0]aresample=48000`, "aformat=sample_fmts=fltp:channel_layouts=stereo", `atrim=0:${sec(mdur)}`, "asetpts=PTS-STARTPTS"];
    if (fi > 0) chain.push(`afade=t=in:st=0:d=${sec(fi)}`);
    if (fo > 0) chain.push(`afade=t=out:st=${sec(Math.max(0, mdur - fo))}:d=${sec(fo)}`);
    chain.push(`volume=${mvol.toFixed(4)}`);
    if (offset > 0.001) chain.push(`adelay=${Math.round(offset * 1000)}|${Math.round(offset * 1000)}`);
    f.push(`${chain.join(",")}[mu]`, "[am][mu]amix=inputs=2:duration=first:normalize=0:dropout_transition=0[aout]");
  } else f.push("[am]anull[aout]");

  args.push("-filter_complex", f.join(";"), "-map", "[vout]", "-map", "[aout]", "-c:v", encoder);
  if (encoder === "libx264") args.push("-preset", "fast", "-profile:v", "high", "-crf", "18", "-maxrate", String(Math.round(bitrate * 1.5)), "-bufsize", String(bitrate * 2));
  else args.push(...hardwareArgs(encoder), "-b:v", String(bitrate), "-maxrate", String(Math.round(bitrate * 1.5)), "-bufsize", String(bitrate * 2));
  // -bf 0: no B-frames, so the video has no negative timestamps and no start-offset edit list. Players such as Windows Media Player, CapCut and phone galleries can freeze or stutter at the very start of files that have them.
  args.push("-bf", "0", "-pix_fmt", "yuv420p", "-r", String(fps), "-force_key_frames", "expr:gte(t,n_forced*2)", "-c:a", "aac", "-b:a", String(audioBitrate), "-ar", "48000", "-movflags", "+faststart", "-t", sec(total));
  return { args, total, width: W, height: H, assText, musicProbe };
}

// Hardware H.264 encoders are tried once per run and cached; anything that fails falls back to libx264.
const encoderCache = new Map();
// Per-encoder quality settings (bitrate-controlled; libx264 uses -preset fast -crf 18 instead).
function hardwareArgs(encoder) {
  switch (encoder) {
    case "h264_nvenc": return ["-preset", "p5", "-profile:v", "high"];
    case "h264_amf": return ["-quality", "quality", "-profile:v", "high"];
    case "h264_qsv": return ["-preset", "medium", "-profile:v", "high"];
    case "h264_videotoolbox": return ["-profile:v", "high"];
    default: return [];
  }
}
// Priority order per platform. Windows: NVIDIA, then AMD, then Intel, then the CPU (libx264).
function encoderPriority(platform = process.platform) {
  return platform === "win32" ? ["h264_nvenc", "h264_amf", "h264_qsv"] : platform === "darwin" ? ["h264_videotoolbox"] : ["h264_nvenc"];
}
// Names of H.264 encoders listed by `ffmpeg -encoders` (the build supports them; the GPU may still be absent).
function parseEncoderList(text) {
  const found = new Set();
  for (const line of String(text).split(/\r?\n/)) { const m = /^\s*V[.\w]{5}\s+(\S+)/.exec(line); if (m && /^(h264_|libx264)/.test(m[1])) found.add(m[1]); }
  return found;
}
async function listEncoders(ffmpeg) {
  try { return parseEncoderList(await runCapture(ffmpeg, ["-hide_banner", "-encoders"], { timeoutMs: 10000 })); } catch { return new Set(); }
}
async function detectEncoder(ffmpeg, preference = "auto") {
  if (preference === "software") return "libx264";
  if (encoderCache.has(ffmpeg)) return encoderCache.get(ffmpeg);
  const listed = await listEncoders(ffmpeg);
  let chosen = "libx264";
  for (const name of encoderPriority()) {
    if (listed.size && !listed.has(name)) continue;
    // Listing is not enough (the GPU or driver may be missing), so prove it with a tiny real encode using the real flags.
    try { await runCapture(ffmpeg, ["-hide_banner", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=256x256:d=0.2", "-frames:v", "2", "-c:v", name, ...hardwareArgs(name), "-pix_fmt", "yuv420p", "-f", "null", "-"], { timeoutMs: 8000 }); chosen = name; break; }
    catch { /* not usable on this machine */ }
  }
  encoderCache.set(ffmpeg, chosen);
  return chosen;
}

function runFfmpeg({ ffmpeg, args, cwd, total, onProgress, onSpawn }) {
  return new Promise((resolve) => {
    const child = spawn(ffmpeg, args, { cwd, windowsHide: true });
    let canceled = false, tail = "", buffer = "";
    if (onSpawn) onSpawn({ cancel() { canceled = true; try { child.kill("SIGKILL"); } catch { /* already gone */ } } });
    child.stderr.on("data", (chunk) => {
      buffer += chunk;
      const parts = buffer.split(/[\r\n]+/); buffer = parts.pop();
      for (const line of parts) {
        tail = (tail + "\n" + line).slice(-4000);
        const m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line);
        if (m && onProgress) {
          const seconds = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
          const speed = /speed=\s*([\d.]+)x/.exec(line);
          onProgress({ percent: total > 0 ? Math.min(99.9, (seconds / total) * 100) : 0, seconds, total, speed: speed ? Number(speed[1]) : null });
        }
      }
    });
    child.on("error", (error) => resolve({ ok: false, canceled, error: error.message, tail }));
    child.on("close", (code) => resolve({ ok: code === 0 && !canceled, canceled, code, error: code === 0 || canceled ? null : (tail.trim().split(/\n/).pop() || `ffmpeg exited with ${code}`), tail }));
  });
}

async function exportClip({ binaries, options, outputPath, onProgress, onSpawn, fontName }) {
  const probes = [];
  for (const input of options.inputs || []) probes.push(await probeMedia(binaries.ffprobe, input.path));
  let musicProbe = null;
  if (options.music && options.music.path) musicProbe = await probeMedia(binaries.ffprobe, options.music.path);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "derricks-edits-"));
  const partial = outputPath + ".part.mp4";
  try {
    const first = await detectEncoder(binaries.ffmpeg, options.encoder);
    const attempts = first === "libx264" ? ["libx264"] : [first, "libx264"];
    let result, plan;
    for (const encoder of attempts) {
      plan = buildExportPlan(options, probes, { encoder, fontName: fontName || "Arial", musicProbe });
      if (plan.assText) fs.writeFileSync(path.join(workDir, "captions.ass"), plan.assText, "utf8");
      result = await runFfmpeg({ ffmpeg: binaries.ffmpeg, args: [...plan.args, partial], cwd: workDir, total: plan.total, onProgress, onSpawn });
      if (result.ok || result.canceled) break;
    }
    if (result.canceled) { fs.rmSync(partial, { force: true }); return { ok: false, canceled: true }; }
    if (!result.ok) { fs.rmSync(partial, { force: true }); return { ok: false, error: result.error || "FFmpeg failed." }; }
    fs.renameSync(partial, outputPath);
    if (onProgress) onProgress({ percent: 100, seconds: plan.total, total: plan.total, speed: null });
    return { ok: true, path: outputPath, size: fs.statSync(outputPath).size, duration: plan.total, width: plan.width, height: plan.height };
  } finally { fs.rmSync(workDir, { recursive: true, force: true }); }
}

// Small speech-friendly audio chunk for Gemini: mono, 16 kHz, 32 kbps.
async function extractAudioChunk({ binaries, input, start = 0, duration, format = "mp3", bitrate = 32000, returnData = true }) {
  const probe = await probeMedia(binaries.ffprobe, input);
  if (!probe.hasAudio) return { ok: false, error: "This file has no audio track." };
  const from = num(start, 0, 0, probe.duration), length = num(duration, probe.duration - from, 0.1, Math.max(0.1, probe.duration - from));
  const tryFormats = format === "aac" ? ["aac"] : ["mp3", "aac"];
  let lastError = "";
  for (const fmt of tryFormats) {
    const out = path.join(os.tmpdir(), `derricks-edits-audio-${process.pid}-${Date.now()}.${fmt === "mp3" ? "mp3" : "m4a"}`);
    const codec = fmt === "mp3" ? ["-c:a", "libmp3lame"] : ["-c:a", "aac", "-movflags", "+faststart"];
    try {
      await runCapture(binaries.ffmpeg, ["-hide_banner", "-v", "error", "-y", "-nostdin", "-ss", sec(from), "-t", sec(length), "-i", input, "-vn", "-ac", "1", "-ar", "16000", ...codec, "-b:a", String(Math.round(bitrate)), out], { timeoutMs: 10 * 60 * 1000 });
      const bytes = fs.statSync(out).size, mime = fmt === "mp3" ? "audio/mpeg" : "audio/mp4";
      const result = { ok: true, mime, format: fmt, bytes, start: from, duration: length };
      if (returnData) { result.data = fs.readFileSync(out); fs.rmSync(out, { force: true }); } else result.path = out;
      return result;
    } catch (error) { lastError = error.message; fs.rmSync(out, { force: true }); }
  }
  return { ok: false, error: lastError || "Audio extraction failed." };
}

module.exports = { MEDIA_EXTENSIONS, resolveBinaries, probeMedia, buildExportPlan, buildAss, detectEncoder, listEncoders, parseEncoderList, encoderPriority, hardwareArgs, runFfmpeg, exportClip, extractAudioChunk, assertMediaFile };
