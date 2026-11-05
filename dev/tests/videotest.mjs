/**
 * videotest.mjs — "Save as video": record the view with the song, end to end.
 *
 * A short generated song (bass pulses + a tone) is given to the harness's
 * player, Record is pressed in the drawer, and the file the browser downloads
 * when the song ends is checked with ffprobe when it is installed: a video
 * stream at the chosen size, an audio stream, and a duration close to the
 * song's. Also: the section is on every view, options persist in the node
 * state, Stop & save mid-song, pause follows the song, Discard, the REC badge,
 * and a looping song stops after one pass.
 *
 *   python3 dev/devserver.py --port 8731 &
 *   node dev/tests/videotest.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import pw from "./_pw.mjs";

const BASE = process.env.NOVA_DEV_URL || "http://127.0.0.1:8731";
let PASS = 0, FAIL = 0;
const ck = (n, ok, d = "") => { ok ? PASS++ : FAIL++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "   " + d : ""}`); };
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), "nova_video_"));

const b = await pw.chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
const ctx = await b.newContext({ viewport: { width: 1300, height: 1000 }, acceptDownloads: true });
const p = await ctx.newPage();
const errs = []; p.on("pageerror", e => errs.push(e.message));
const downloads = [];
p.on("download", d => downloads.push(d));
await p.goto(`${BASE}/dev/harness-vuenode.html?real=1`, { waitUntil: "networkidle" });
await p.waitForFunction(() => window.__ready === true);

// Give the player a real, short song: a WAV made here, as a blob URL.
await p.evaluate(() => {
  window.__song = (seconds) => {
    const sr = 48000, n = sr * seconds, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, "data"); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) {
      const t = i / sr, kick = Math.exp(-((t * 2) % 1) * 8);
      const s = 0.6 * kick * Math.sin(2 * Math.PI * 55 * t) + 0.15 * Math.sin(2 * Math.PI * 440 * t);
      v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 32000, true);
    }
    return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
  };
  const h = window.__host;
  h.engine.el.src = window.__song(4);
  h.engine.el.load();
});
await p.waitForFunction(() => window.__host.engine.el.readyState >= 1, null, { timeout: 10000 });

const sec = s => `details[data-section="${s}"]`;
const R1 = await p.evaluate(async (sec) => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const h = window.__host, ctl = h.panel.controller;
  const show = view => { h.state.viewMode = view; h.panel.refresh(); };
  const out = {};
  if (!h.state.panelOpen) h._togglePanel();
  show("waveform"); await sleep(200);
  out.onWaveform = !!h.element.querySelector(sec);
  show("halo"); await sleep(300);
  const s = h.element.querySelector(sec);
  out.onHalo = !!s;
  s.open = true;
  out.formats = ctl.videoState().formats;
  out.defaults = ctl.videoOptions();
  // Choose 720p / 30 fps through the drawer's own selects.
  const sels = [...s.querySelectorAll("select")];
  const sizeSel = sels.find(x => [...x.options].some(o => o.value === "720p"));
  sizeSel.value = "720p"; sizeSel.dispatchEvent(new Event("change"));
  out.saved = JSON.parse(JSON.stringify(h.state.video || null));
  out.recBtn = !!s.querySelector(".nova-video__rec");
  s.querySelector(".nova-video__rec").click();
  await sleep(1500);
  const st = ctl.videoState();
  out.during = st.recording;
  out.playing = h.engine.playing;
  out.badge = await new Promise(r => requestAnimationFrame(() => r(true)));
  // REC badge pixels: red text in the badge row, top right.
  const c = h.canvas, k = c.width / h._cssW, L = h._layout();
  const d = c.getContext("2d").getImageData(Math.round((L.w - 60) * k), Math.round(10 * k), Math.round(50 * k), Math.round(14 * k)).data;
  let red = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] < 120) red++;
  out.badgeRed = red;
  out.statusText = s.querySelector(".nova-seq__rectext")?.textContent || "";
  return out;
}, sec("video"));

// Wait for the song to end and the file to arrive.
await p.waitForFunction(() => !!window.__host.panel.controller.videoState().last, null, { timeout: 20000 }).catch(() => {});
const R2 = await p.evaluate(() => {
  const ctl = window.__host.panel.controller, el = window.__host.engine.el;
  return { state: ctl.videoState(), playing: window.__host.engine.playing, dbg: { t: el.currentTime, ended: el.ended, paused: el.paused, dur: el.duration, loop: el.loop } };
});
await p.waitForTimeout(300);
let file1 = null;
if (downloads[0]) { file1 = path.join(OUT, downloads[0].suggestedFilename()); await downloads[0].saveAs(file1); }

const probe = f => {
  try {
    const j = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", f]).toString());
    const vs = j.streams.find(s => s.codec_type === "video"), as = j.streams.find(s => s.codec_type === "audio");
    // WebM from MediaRecorder often has no duration in the header: count by decoding.
    let dur = parseFloat(j.format.duration);
    if (!Number.isFinite(dur)) {
      const t = execFileSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "packet=pts_time", "-of", "csv=p=0", f]).toString().trim().split("\n");
      dur = parseFloat(t[t.length - 1]);
    }
    const frames = parseInt(execFileSync("ffprobe", ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", f]).toString(), 10);
    return { w: vs?.width, h: vs?.height, vcodec: vs?.codec_name, acodec: as?.codec_name, dur, frames };
  } catch (e) { return { error: String(e.message || e).slice(0, 200) }; }
};
let hasProbe = true;
try { execFileSync("ffprobe", ["-version"]); } catch { hasProbe = false; }
const P1 = file1 && hasProbe ? probe(file1) : null;

// -- Stop & save mid-song, pause follows the song, Discard, loop --------------
const R3 = await p.evaluate(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const h = window.__host, ctl = h.panel.controller, out = {};
  h.engine.el.src = window.__song(6); h.engine.el.load();
  await new Promise(r => h.engine.el.readyState >= 1 ? r() : h.engine.el.addEventListener("loadedmetadata", r, { once: true }));
  let res = await ctl.videoStart(); out.start2 = res.ok;
  await sleep(1000);
  h.engine.pause(); await sleep(600);
  out.pausedState = ctl.videoState().recording?.paused;
  const s1 = ctl.videoState().recording?.seconds; await sleep(500);
  out.pausedClockHeld = Math.abs(ctl.videoState().recording.seconds - s1) < 0.05;
  await h.engine.play(); await sleep(700);
  out.resumed = ctl.videoState().recording?.paused === false;
  res = await ctl.videoStop(); out.stopMid = res.ok; out.stopMsg = res.message;
  out.stopEngineStillPlaying = h.engine.playing;
  h.engine.pause();

  // Discard: no file.
  res = await ctl.videoStart(); await sleep(600);
  ctl.videoCancel(); await sleep(200);
  out.afterDiscard = ctl.videoState().recording;

  // A looping song stops after one pass.
  h.engine.el.src = window.__song(2); h.engine.el.load();
  await new Promise(r => h.engine.el.readyState >= 1 ? r() : h.engine.el.addEventListener("loadedmetadata", r, { once: true }));
  h.state.looping = true; h.engine.setLooping(true);
  res = await ctl.videoStart();
  for (let i = 0; i < 60 && ctl.videoState().recording; i++) await sleep(100);
  out.loopStopped = !ctl.videoState().recording;
  out.loopStillPlaying = h.engine.playing;
  h.engine.pause(); h.state.looping = false; h.engine.setLooping(false);
  return out;
});
await p.waitForTimeout(500);

ck("the video section is on measurement views too", R1.onWaveform);
ck("…and on Halo", R1.onHalo);
ck("this browser can record", R1.formats.available && (R1.formats.mp4 || R1.formats.webm), JSON.stringify(R1.formats));
ck("defaults: 1080p, 30 fps, auto format, from the start", R1.defaults.size === "1080p" && R1.defaults.fps === 30 && R1.defaults.format === "auto" && R1.defaults.fromStart === true, JSON.stringify(R1.defaults));
ck("a size chosen in the drawer is saved in the node state", R1.saved && R1.saved.size === "720p", JSON.stringify(R1.saved));
ck("Record plays the song and records", R1.during && R1.playing, JSON.stringify(R1.during));
ck("…at the chosen size", R1.during && R1.during.width === 1280 && R1.during.height === 720);
ck("…with the song's audio", R1.during && R1.during.audio === true);
ck("a REC badge shows on the player", R1.badgeRed > 5, `${R1.badgeRed} red px`);
ck("the drawer shows the recording", /REC/.test(R1.statusText), R1.statusText);
ck("when the song ends the file is finished", !!R2.state.last && !R2.state.recording, JSON.stringify(R2.state.last) + " " + JSON.stringify(R2.dbg));
ck("…and the browser downloads it", !!file1 && fs.existsSync(file1) && fs.statSync(file1).size > 10000, file1 ? `${path.basename(file1)} ${fs.statSync(file1).size} B` : "no download");
ck("auto picks H.264 MP4, or WebM — never VP9 inside MP4", !P1 || (file1.endsWith(".mp4") ? P1.vcodec === "h264" : P1.vcodec === "vp9" || P1.vcodec === "vp8"), P1 ? `${path.extname(file1)} ${P1.vcodec}` : "");
ck("the file is named after the song and view", !!file1 && /_halo_\d{8}-\d{6}\.(mp4|webm)$/.test(file1), file1 ? path.basename(file1) : "");
if (P1) {
  ck("ffprobe: video stream at 1280×720", P1.w === 1280 && P1.h === 720, JSON.stringify(P1));
  ck("ffprobe: has an audio stream", !!P1.acodec, P1.acodec || "none");
  ck("ffprobe: frames are captured continuously (not one a second)", P1.frames >= 16, `${P1.frames} frames in ${P1.dur?.toFixed?.(1)} s (software rendering here; a GPU does 30)`);
  ck("ffprobe: length close to the 4 s song", P1.dur > 3.2 && P1.dur < 5.5, `${P1.dur} s`);
} else console.log("  (ffprobe not installed — file contents not checked)");
ck("Stop & save mid-song saves", R3.stopMid, R3.stopMsg);
ck("…and leaves the song playing", R3.stopEngineStillPlaying === true);
ck("pausing the song pauses the recording", R3.pausedState === true && R3.pausedClockHeld);
ck("playing again resumes it", R3.resumed);
ck("Discard ends it without a file", R3.afterDiscard === null && downloads.length === 3, `${downloads.length} downloads: song end, Stop & save, loop`);
ck("a looping song stops recording after one pass", R3.loopStopped && downloads.length === 3, `${downloads.length} downloads`);
ck("no page errors", errs.length === 0, errs.join(" | "));

fs.rmSync(OUT, { recursive: true, force: true });
await b.close();
console.log(`\n${PASS} passed, ${FAIL} failed`);
process.exit(FAIL ? 1 : 0);
