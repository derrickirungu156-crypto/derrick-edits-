"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ff = require("../electron/ffmpeg.js");

const binaries = ff.resolveBinaries();
const available = spawnSync(binaries.ffmpeg, ["-version"]).status === 0 && spawnSync(binaries.ffprobe, ["-version"]).status === 0;
const skip = available ? false : "ffmpeg/ffprobe not available";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "de-test-"));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

function make(name, args) {
  const file = path.join(dir, name);
  const r = spawnSync(binaries.ffmpeg, ["-hide_banner", "-v", "error", "-y", ...args, file]);
  assert.equal(r.status, 0, String(r.stderr));
  return file;
}

test("buildExportPlan builds a concat graph with fill crop, captions, music and fades", { skip }, async () => {
  const a = make("a.mp4", ["-f", "lavfi", "-i", "testsrc=size=640x360:rate=25:duration=3", "-f", "lavfi", "-i", "sine=frequency=440:duration=3", "-shortest", "-pix_fmt", "yuv420p"]);
  const pa = await ff.probeMedia(binaries.ffprobe, a);
  assert.equal(pa.width, 640); assert.equal(pa.hasAudio, true); assert.ok(Math.abs(pa.duration - 3) < 0.2);
  const plan = ff.buildExportPlan({
    inputs: [{ path: a, start: 0.5, end: 2 }, { path: a, start: 1, end: 3 }], width: 360, height: 640, fit: "fill", cropOffsetX: -0.5,
    texts: [{ text: "Hi", start: 0, end: 2, kind: "caption", x: 0.4, y: 0.5 }], music: { path: a, start: 0, offset: 1, duration: 2, volume: 0.4, fadeIn: 0.5, fadeOut: 0.5 },
    color: { brightness: 110, contrast: 120, saturation: 80 }, sourceVolume: 1.5
  }, [pa, pa]);
  assert.equal(plan.width, 360); assert.equal(plan.height, 640); assert.ok(Math.abs(plan.total - 3.5) < 0.01);
  const graph = plan.args[plan.args.indexOf("-filter_complex") + 1];
  for (const part of ["concat=n=2", "crop=360:640", "ass=captions.ass", "amix=inputs=2", "afade=t=in", "afade=t=out", "adelay=1000", "lutrgb", "eq=contrast=1.2000", "volume=1.5000"]) assert.ok(graph.includes(part), part);
  assert.match(plan.assText, /\\pos\(144,320\)/);
  assert.throws(() => ff.buildExportPlan({ inputs: [] }, []), /No clips/);
});

test("exportClip renders 9:16 mp4 with joined pieces, a silent source, captions and music; reports progress", { skip }, async () => {
  const withAudio = make("v1.mp4", ["-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=4", "-f", "lavfi", "-i", "sine=frequency=330:duration=4", "-shortest", "-pix_fmt", "yuv420p"]);
  const silent = make("v2.mp4", ["-f", "lavfi", "-i", "testsrc2=size=320x240:rate=24:duration=3", "-pix_fmt", "yuv420p"]);
  const music = make("m.mp3", ["-f", "lavfi", "-i", "sine=frequency=880:duration=5"]);
  const out = path.join(dir, "out.mp4"), progress = [];
  const result = await ff.exportClip({
    binaries, outputPath: out, onProgress: (p) => progress.push(p.percent),
    options: {
      inputs: [{ path: withAudio, start: 1, end: 3 }, { path: silent, start: 0, end: 2 }], width: 360, height: 640, fit: "blur", fps: 30, videoBitrate: 2e6, encoder: "software",
      texts: [{ text: "Hello world", start: 0.5, end: 3, kind: "caption", position: "bottom" }], music: { path: music, start: 0, offset: 0.5, duration: 3, volume: 0.3, fadeIn: 0.5, fadeOut: 0.5 }
    }
  });
  assert.equal(result.ok, true, result.error);
  const info = await ff.probeMedia(binaries.ffprobe, out);
  assert.equal(info.width, 360); assert.equal(info.height, 640); assert.equal(info.hasAudio, true); assert.equal(info.videoCodec, "h264");
  assert.ok(Math.abs(info.duration - 4) < 0.25, `duration ${info.duration}`);
  assert.ok(progress.length > 0 && progress.at(-1) === 100);
  assert.equal(fs.existsSync(out + ".part.mp4"), false);
});

test("exportClip can be cancelled and leaves no partial file", { skip }, async () => {
  const src = make("long.mp4", ["-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30:duration=60", "-pix_fmt", "yuv420p"]);
  const out = path.join(dir, "cancel.mp4");
  let handle;
  const run = ff.exportClip({ binaries, outputPath: out, onSpawn: (h) => { handle = h; }, options: { inputs: [{ path: src }], width: 1280, height: 720, encoder: "software" } });
  await new Promise((resolve) => setTimeout(resolve, 600));
  handle.cancel();
  const result = await run;
  assert.equal(result.canceled, true);
  assert.equal(fs.existsSync(out), false); assert.equal(fs.existsSync(out + ".part.mp4"), false);
});

test("extractAudioChunk returns a small mono 16 kHz chunk", { skip }, async () => {
  const src = make("speech.mp4", ["-f", "lavfi", "-i", "testsrc=size=320x180:rate=15:duration=6", "-f", "lavfi", "-i", "sine=frequency=500:duration=6", "-shortest", "-pix_fmt", "yuv420p"]);
  const chunk = await ff.extractAudioChunk({ binaries, input: src, start: 1, duration: 4 });
  assert.equal(chunk.ok, true, chunk.error);
  assert.equal(chunk.mime, "audio/mpeg"); assert.ok(chunk.data.length > 4000 && chunk.data.length < 30000, `bytes ${chunk.data.length}`);
  const asFile = path.join(dir, "chunk.mp3"); fs.writeFileSync(asFile, chunk.data);
  const probe = JSON.parse(spawnSync(binaries.ffprobe, ["-v", "error", "-print_format", "json", "-show_streams", asFile]).stdout);
  assert.equal(probe.streams[0].channels, 1); assert.equal(Number(probe.streams[0].sample_rate), 16000);
  const silent = make("nov.mp4", ["-f", "lavfi", "-i", "testsrc=size=320x180:rate=15:duration=2", "-pix_fmt", "yuv420p"]);
  assert.equal((await ff.extractAudioChunk({ binaries, input: silent })).ok, false);
});

test("media path validation rejects relative paths and unsupported types", () => {
  assert.throws(() => ff.assertMediaFile("clip.mp4"), /absolute/);
  assert.throws(() => ff.assertMediaFile(path.join(os.tmpdir(), "x.exe")), /Unsupported/);
});

test("Windows encoder priority is NVENC, AMF, QuickSync, then libx264", () => {
  assert.deepEqual(ff.encoderPriority("win32"), ["h264_nvenc", "h264_amf", "h264_qsv"]);
});

test("parseEncoderList reads H.264 encoders from `ffmpeg -encoders` output", () => {
  const sample = [" V....D libx264              libx264 H.264 (codec h264)", " V....D h264_nvenc          NVIDIA NVENC H.264 encoder (codec h264)", " V....D h264_amf            AMD AMF H.264 Encoder (codec h264)",
    " V....D h264_qsv            H.264 / AVC (Intel Quick Sync Video acceleration) (codec h264)", " V....D libx265            libx265 H.265", " A....D aac                 AAC"].join("\r\n");
  assert.deepEqual([...ff.parseEncoderList(sample)].sort(), ["h264_amf", "h264_nvenc", "h264_qsv", "libx264"]);
});

test("every encoder plan writes yuv420p + faststart MP4; libx264 uses preset fast and CRF 18", { skip }, async () => {
  const a = make("enc.mp4", ["-f", "lavfi", "-i", "testsrc=size=320x180:rate=25:duration=2", "-pix_fmt", "yuv420p"]);
  const pa = await ff.probeMedia(binaries.ffprobe, a);
  for (const encoder of ["libx264", "h264_nvenc", "h264_amf", "h264_qsv"]) {
    const plan = ff.buildExportPlan({ inputs: [{ path: a, start: 0, end: 1 }], width: 360, height: 640, fit: "blur" }, [pa], { encoder });
    const args = plan.args, at = (flag) => args[args.indexOf(flag) + 1];
    assert.equal(at("-c:v"), encoder); assert.equal(at("-pix_fmt"), "yuv420p"); assert.equal(at("-movflags"), "+faststart");
    if (encoder === "libx264") { assert.equal(at("-preset"), "fast"); assert.equal(at("-crf"), "18"); } else assert.ok(!args.includes("-crf"));
  }
});

test("detectEncoder falls back to libx264 when no GPU encoder works", { skip }, async () => {
  const name = await ff.detectEncoder(binaries.ffmpeg);
  assert.ok(["libx264", ...ff.encoderPriority()].includes(name));
  assert.equal(await ff.detectEncoder(binaries.ffmpeg, "software"), "libx264");
});
