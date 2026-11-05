/**
 * offlinetest.mjs — "Render faster than real time", and the video extras
 * (fade, title, save to ComfyUI output), end to end.
 *
 * A 6 s song is written to the dev server's audio folder; the harness player
 * renders it offline at 720p / 30 fps with a fade and a title, saving to both
 * the browser and ComfyUI's output folder. The file is checked with ffprobe
 * and ffmpeg: VP9 + Opus, exactly 180 frames, about 6 s, the first frame dark
 * (fade), a middle frame with the title, the last frame dark again. Then a
 * render is cancelled halfway, and the real-time recorder is checked for the
 * same fade and title.
 *
 *   python3 dev/devserver.py --port 8731 &
 *   node dev/tests/offlinetest.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import pw from "./_pw.mjs";

const BASE = process.env.NOVA_DEV_URL || "http://127.0.0.1:8731";
let PASS = 0, FAIL = 0;
const ck = (n, ok, d = "") => { ok ? PASS++ : FAIL++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "   " + d : ""}`); };
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), "nova_offline_"));
const AUDIO = process.env.NOVA_DEV_AUDIO || path.join(os.tmpdir(), "nova_dev_audio");
const VIDEOS = process.env.NOVA_VIDEOS_DIR || path.join(os.tmpdir(), "nova_dev_videos");
fs.mkdirSync(AUDIO, { recursive: true });

// -- a 6 s stereo song: kick + tone -------------------------------------------
{
  const sr = 48000, secs = 6, n = sr * secs, buf = Buffer.alloc(44 + n * 4);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const t = i / sr, kick = Math.exp(-((t * 2) % 1) * 8);
    const s = 0.55 * kick * Math.sin(2 * Math.PI * 55 * t) + 0.15 * Math.sin(2 * Math.PI * 440 * t);
    const v = Math.round(Math.max(-1, Math.min(1, s)) * 32000);
    buf.writeInt16LE(v, 44 + i * 4); buf.writeInt16LE(v, 46 + i * 4);
  }
  fs.writeFileSync(path.join(AUDIO, "t.wav"), buf);
}
const before = new Set(fs.existsSync(VIDEOS) ? fs.readdirSync(VIDEOS) : []);

const b = await pw.chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
const ctx = await b.newContext({ viewport: { width: 1300, height: 1000 }, acceptDownloads: true });
const p = await ctx.newPage();
const errs = []; p.on("pageerror", e => errs.push(e.message));
const downloads = []; p.on("download", d => downloads.push(d));
await p.goto(`${BASE}/dev/harness-vuenode.html?real=1`, { waitUntil: "networkidle" });
await p.waitForFunction(() => window.__ready === true);

// -- options, bit rates, logo (no rendering) ------------------------------------
const R0 = await p.evaluate(async () => {
  const ve = await import("/web/core/video-export.js");
  const o = ve.normaliseVideo({ size: "2160p", fps: 60, mbps: 0, fadeSec: 99, titlePos: "nope", logoSize: 1, saveTo: "both", titleText: "x".repeat(500) });
  const yt = s => ve.videoMbps({ mbps: 0, fps: s[2] }, s[0], s[1]);
  // Logo: a red square drawn in the chosen corner.
  const logo = document.createElement("canvas"); logo.width = logo.height = 40;
  logo.getContext("2d").fillStyle = "#ff0000"; logo.getContext("2d").fillRect(0, 0, 40, 40);
  const c = document.createElement("canvas"); c.width = 400; c.height = 200;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.fillStyle = "#000"; x.fillRect(0, 0, 400, 200);
  ve.drawOverlays(x, 0, 0, 400, 200, { ...ve.DEFAULT_VIDEO, logo: true, logoCorner: "top-right", logoSize: 10, logoOpacity: 1 }, { recT: 1, logoImg: logo });
  const tr = [...x.getImageData(370, 20, 1, 1).data.slice(0, 3)], bl = [...x.getImageData(20, 180, 1, 1).data.slice(0, 3)];
  return { has4k: !!ve.VIDEO_SIZES["2160p"], o, yt1080: yt([1920, 1080, 30]), yt4k60: yt([3840, 2160, 60]), ytVert: yt([1080, 1920, 30]),
           fixed: ve.videoMbps({ mbps: 24, fps: 30 }, 1920, 1080), tr, bl,
           hold: [ve.titleAlpha({ titleHold: 5 }, 0.4), ve.titleAlpha({ titleHold: 5 }, 3), ve.titleAlpha({ titleHold: 5 }, 7)],
           fade: [ve.fadeFactor({ fade: true, fadeSec: 2 }, 0, 0, 60), ve.fadeFactor({ fade: true, fadeSec: 2 }, 30, 30, 60), ve.fadeFactor({ fade: true, fadeSec: 2 }, 59, 59, 60), ve.fadeFactor({ fade: false }, 0, 0, 60)],
           name: ve.titleText({ titleText: "" }, "songs/My_Great Song.wav"),
           style: (() => {
             // Title colour, size and font: count reddish / bluish pixels of a
             // red title and a blue artist line on black.
             const draw = extra => {
               const c2 = document.createElement("canvas"); c2.width = 640; c2.height = 360;
               const g = c2.getContext("2d", { willReadFrequently: true });
               g.fillStyle = "#000"; g.fillRect(0, 0, 640, 360);
               ve.drawOverlays(g, 0, 0, 640, 360, { ...ve.DEFAULT_VIDEO, title: true, titleText: "Money for nothing", artistText: "Joe", titleHold: 0,
                                                     titleColor: "#ff0000", artistColor: "#0000ff", ...extra }, { recT: 5 });
               const d = g.getImageData(0, 0, 640, 360).data;
               let red = 0, blue = 0;
               for (let i = 0; i < d.length; i += 4) { if (d[i] > 150 && d[i + 2] < 60) red++; if (d[i + 2] > 150 && d[i] < 60) blue++; }
               return { red, blue };
             };
             const n = ve.normaliseVideo({ titleFont: "impact", titleSize: 999, titleColor: "#FFAA00", artistFont: "bogus", artistSize: 10, artistColor: "red", artistFontName: "x".repeat(200) });
             return { base: draw({}), big: draw({ titleSize: 200, artistSize: 200 }), serif: draw({ titleFont: "times" }),
                      n, defaults: [ve.DEFAULT_VIDEO.titleColor, ve.DEFAULT_VIDEO.titleSize, ve.DEFAULT_VIDEO.titleFont],
                      custom: ve.fontFamily("custom", 'Bebas Neue"; color:red'), customEmpty: ve.fontFamily("custom", ""),
                      fonts: Object.keys(ve.TITLE_FONTS).length };
           })() };
});

const R1 = await p.evaluate(async () => {
  const h = window.__host, ctl = h.panel.controller;
  h.state.viewMode = "halo"; h.panel.refresh();
  const st = ctl.videoState();
  ctl.videoSetOptions({ offline: true, size: "720p", fps: 30, fade: true, fadeSec: 1,
                        title: true, titleText: "Test Song", artistText: "Nova", titleHold: 0, saveTo: "both" });
  const t0 = performance.now();
  let maxPct = 0, sawRender = false;
  const poll = setInterval(() => { const r = ctl.videoState().rendering; if (r) { sawRender = true; if (r.total) maxPct = Math.max(maxPct, r.done / r.total); } }, 100);
  const res = await ctl.videoStart();
  clearInterval(poll);
  return { supported: st.offlineSupported, res, ms: performance.now() - t0, sawRender, maxPct, after: ctl.videoState() };
});
await p.waitForTimeout(500);
let file = null;
if (downloads[0]) { file = path.join(OUT, downloads[0].suggestedFilename()); await downloads[0].saveAs(file); }
const savedOut = (fs.existsSync(VIDEOS) ? fs.readdirSync(VIDEOS) : []).filter(f => !before.has(f));

const probe = f => {
  const j = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", f]).toString());
  const vs = j.streams.find(s => s.codec_type === "video"), as = j.streams.find(s => s.codec_type === "audio");
  const frames = parseInt(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", f]).toString(), 10);
  return { w: vs?.width, h: vs?.height, vcodec: vs?.codec_name, acodec: as?.codec_name, dur: parseFloat(j.format.duration), frames };
};
// Mean brightness of frame n, and of the title's corner.
const frameStats = (f, n) => {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", f, "-vf", `select=eq(n\\,${n}),scale=128:72,format=gray`, "-frames:v", "1", "-f", "rawvideo", "-"]);
  let all = 0, corner = 0, cn = 0, white = 0;
  for (let y = 0; y < 72; y++) for (let x = 0; x < 128; x++) {
    const v = raw[y * 128 + x]; all += v;
    if (y > 50 && x < 60) { corner += v; cn++; if (v > 150) white++; }   // text, anti-aliased at 128 px
  }
  return { mean: all / raw.length, corner: corner / cn, white };
};
let P = null, F0, F90, Flast;
let hasTools = true;
try { execFileSync("ffprobe", ["-version"]); } catch { hasTools = false; }
if (file && hasTools) { P = probe(file); F0 = frameStats(file, 0); F90 = frameStats(file, 90); Flast = frameStats(file, P.frames - 1); }

// -- cancel halfway --------------------------------------------------------------
const R2 = await p.evaluate(async () => {
  const ctl = window.__host.panel.controller;
  ctl.videoSetOptions({ fps: 30, size: "720p", saveTo: "download" });
  const run = ctl.videoStart();
  for (let i = 0; i < 100 && !(ctl.videoState().rendering?.done > 20); i++) await new Promise(r => setTimeout(r, 50));
  const mid = ctl.videoState().rendering;
  ctl.videoCancel();
  const res = await run;
  return { res, mid: !!mid, after: ctl.videoState() };
});
await p.waitForTimeout(400);
const downloadsAfterCancel = downloads.length;

// -- real time: the same fade and title ------------------------------------------
const R3 = await p.evaluate(async () => {
  const h = window.__host, ctl = h.panel.controller;
  const sr = 48000, n = sr * 3, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(2 * Math.PI * 220 * i / sr) * 8000, true);
  h.engine.el.src = URL.createObjectURL(new Blob([buf], { type: "audio/wav" })); h.engine.el.load();
  await new Promise(r => h.engine.el.readyState >= 1 ? r() : h.engine.el.addEventListener("loadedmetadata", r, { once: true }));
  ctl.videoSetOptions({ offline: false, size: "720p", fps: 30, fade: true, fadeSec: 1, title: true, saveTo: "download" });
  const res = await ctl.videoStart();
  for (let i = 0; i < 100 && !ctl.videoState().last?.name?.endsWith("webm") && ctl.videoState().recording; i++) await new Promise(r => setTimeout(r, 100));
  for (let i = 0; i < 60 && ctl.videoState().recording; i++) await new Promise(r => setTimeout(r, 100));
  return { res, recording: ctl.videoState().recording };
});
await p.waitForTimeout(600);
let rtFile = null, RT0, RTmid;
const rtDl = downloads[downloadsAfterCancel];
if (rtDl) { rtFile = path.join(OUT, "rt-" + rtDl.suggestedFilename()); await rtDl.saveAs(rtFile); }
if (rtFile && hasTools) {
  const n = parseInt(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", rtFile]).toString(), 10);
  RT0 = frameStats(rtFile, 0); RTmid = frameStats(rtFile, Math.floor(n / 2));
}
await b.close();

ck("4K is a size option", R0.has4k);
ck("options are kept in range", R0.o.size === "2160p" && R0.o.fps === 60 && R0.o.mbps === 0 && R0.o.fadeSec === 10 && R0.o.titlePos === "bottom-left" && R0.o.logoSize === 3 && R0.o.saveTo === "both" && R0.o.titleText.length === 200, JSON.stringify(R0.o).slice(0, 160));
ck("YouTube bit rate: 1080p30 12, 4K60 102, vertical like 1080p", R0.yt1080 === 12 && R0.yt4k60 === 102 && R0.ytVert === 12, `${R0.yt1080} / ${R0.yt4k60} / ${R0.ytVert}`);
ck("a fixed quality is used as set", R0.fixed === 24);
ck("logo: drawn in the chosen corner only", R0.tr[0] > 200 && R0.bl[0] < 20, `top-right ${R0.tr} bottom-left ${R0.bl}`);
ck("title: fades in, holds, fades out", R0.hold[0] < 1 && R0.hold[1] === 1 && R0.hold[2] === 0, JSON.stringify(R0.hold));
ck("fade: 0 at the start, 1 in the middle, down near the end, 1 when off", JSON.stringify(R0.fade) === JSON.stringify([0, 1, 0.5, 1]), JSON.stringify(R0.fade));
ck("title style: defaults white, 100 %, sans", JSON.stringify(R0.style.defaults) === JSON.stringify(["#ffffff", 100, "sans"]), JSON.stringify(R0.style.defaults));
ck("title style: options kept in range (font, size 30–300 %, #rrggbb colour)", R0.style.n.titleFont === "impact" && R0.style.n.titleSize === 300 && R0.style.n.titleColor === "#ffaa00"
   && R0.style.n.artistFont === "sans" && R0.style.n.artistSize === 30 && R0.style.n.artistColor === "#dbdbdb" && R0.style.n.artistFontName.length === 80, JSON.stringify(R0.style.n).slice(0, 200));
ck("title style: the title and artist are drawn in their own colours", R0.style.base.red > 200 && R0.style.base.blue > 30, JSON.stringify(R0.style.base));
ck("title style: 200 % size draws much bigger text", R0.style.big.red > R0.style.base.red * 2.5 && R0.style.big.blue > R0.style.base.blue * 2.5, `${JSON.stringify(R0.style.base)} → ${JSON.stringify(R0.style.big)}`);
ck("title style: a different font changes the text", Math.abs(R0.style.serif.red - R0.style.base.red) > 50, `${R0.style.base.red} vs ${R0.style.serif.red}`);
ck("title style: a typed font name is cleaned and falls back to sans", R0.style.custom.startsWith('"Bebas Neue colorred", ') && !R0.style.custom.includes(";") && R0.style.customEmpty.includes("sans-serif"), R0.style.custom);
ck("title style: a dozen fonts plus Other", R0.style.fonts >= 12, String(R0.style.fonts));
ck("title defaults to the song's file name", R0.name === "My Great Song", R0.name);
ck("this browser can render offline (WebCodecs)", R1.supported === true);
ck("the offline render finished", R1.res.ok, R1.res.message);
ck("…showed progress while rendering", R1.sawRender && R1.maxPct > 0.5, `${Math.round(R1.maxPct * 100)}% seen`);
console.log(`  (rendered 6 s of song in ${(R1.ms / 1000).toFixed(1)} s here — software rendering; a GPU machine is faster)`);
ck("…downloaded a WebM", !!file && file.endsWith(".webm"), file ? path.basename(file) : "none");
ck("…and saved it to ComfyUI's output folder too", savedOut.some(f => f.endsWith(".webm")), savedOut.join(", ") || "nothing");
if (P) {
  ck("ffprobe: VP9 video at 1280×720", (P.vcodec === "vp9" || P.vcodec === "vp8") && P.w === 1280 && P.h === 720, JSON.stringify(P));
  ck("ffprobe: Opus audio", P.acodec === "opus", P.acodec);
  ck("ffprobe: every frame — 6 s × 30 fps = 180", P.frames === 180, String(P.frames));
  ck("ffprobe: length 6 s", Math.abs(P.dur - 6) < 0.15, `${P.dur} s`);
  ck("fade: the first frame is black", F0.mean < 3, F0.mean.toFixed(1));
  ck("fade: the middle frame is not", F90.mean > F0.mean + 5, `${F0.mean.toFixed(1)} → ${F90.mean.toFixed(1)}`);
  ck("fade: the last frame is dark again", Flast.mean < F90.mean / 2, Flast.mean.toFixed(1));
  ck("title: white text in the bottom-left corner mid-video", F90.white > 10, `${F90.white} white px`);
} else console.log("  (ffprobe/ffmpeg not installed — file contents not checked)");
ck("cancel: stops a render halfway", R2.mid && R2.res.ok === false && /cancel/i.test(R2.res.message) && !R2.after.rendering, R2.res.message);
ck("…without saving anything", downloadsAfterCancel === 1, `${downloadsAfterCancel} downloads`);
ck("real time: recorded", R3.res.ok && !!rtFile, R3.res.message);
if (RT0) {
  ck("real time: fades in from black", RT0.mean < RTmid.mean / 2, `${RT0.mean.toFixed(1)} → ${RTmid.mean.toFixed(1)}`);
  ck("real time: the title is drawn", RTmid.white > 10, `${RTmid.white} white px`);
}
ck("no page errors", errs.length === 0, errs.join(" | "));

fs.rmSync(OUT, { recursive: true, force: true });
for (const f of savedOut) fs.rmSync(path.join(VIDEOS, f), { force: true });
console.log(`\n${PASS} passed, ${FAIL} failed`);
process.exit(FAIL ? 1 : 0);
