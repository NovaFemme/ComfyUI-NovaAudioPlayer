/**
 * seqstreamtest.mjs — image-sequence backgrounds under real load: big frames
 * streamed in real time, read back from the canvas.
 *
 * 160 full-HD PNG frames (~600 KB each, an index encoded in a corner block)
 * play at 12, 24 and 30 fps for 6 s while each drawn frame is identified.
 * The rules that must hold whatever the machine can manage:
 *   - never a frame from ahead of the song;
 *   - never a step back to an older frame (it looked like the video jumping
 *     between scenes on a user's machine);
 *   - at a rate this machine can decode, the shown frame is the right one.
 * At rates it cannot decode it drops frames; the numbers are printed.
 *
 *   python3 dev/devserver.py --port 8731 &
 *   node dev/tests/seqstreamtest.mjs
 */
import fs from "node:fs";
import path from "node:path";
import pw from "./_pw.mjs";

const BASE = process.env.NOVA_DEV_URL || "http://127.0.0.1:8731";
let PASS = 0, FAIL = 0;
const ck = (n, ok, d = "") => { ok ? PASS++ : FAIL++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "   " + d : ""}`); };

const b = await pw.chromium.launch();
const p = await b.newPage();
const errs = []; p.on("pageerror", e => errs.push(e.message));
await p.goto(`${BASE}/dev/harness.html`, { waitUntil: "networkidle" });

const FOLDER = `seqstream-${Date.now().toString(36)}`, N = 160;
const folder = (await p.evaluate(() => fetch("/nova_player/backgrounds").then(r => r.json()))).seqFolder;
const dir = path.join(folder, FOLDER);
fs.mkdirSync(dir, { recursive: true });
// A busy base frame (coarse noise keeps the PNG big, like a real video
// frame), then per frame it slides and the index block changes — made in the
// page, ten at a time, saved here.
await p.evaluate(() => {
  const c = document.createElement("canvas"); c.width = 1920; c.height = 1024;
  const x = c.getContext("2d");
  let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < 1024; y += 6) for (let xx = 0; xx < 1920; xx += 6) {
    x.fillStyle = `rgb(${(r() * 255) | 0},${(r() * 120) | 0},${(r() * 255) | 0})`; x.fillRect(xx, y, 6, 6); }
  window.__base = c;
});
for (let from = 1; from <= N; from += 10) {
  const batch = await p.evaluate(({ from, N }) => {
    const c = document.createElement("canvas"); c.width = 1920; c.height = 1024;
    const x = c.getContext("2d"), out = [];
    for (let i = from; i < from + 10 && i <= N; i++) {
      x.drawImage(window.__base, -i * 9, 0); x.drawImage(window.__base, 1920 - i * 9, 0);
      x.fillStyle = `rgb(${i % 256},${i >> 8},77)`; x.fillRect(1800, 0, 120, 120);
      out.push(c.toDataURL("image/png").split(",")[1]);
    }
    return out;
  }, { from, N });
  batch.forEach((png, k) => fs.writeFileSync(path.join(dir, String(from + k).padStart(5, "0") + ".png"), Buffer.from(png, "base64")));
}
console.log(`  (${N} frames, ${(fs.statSync(path.join(dir, "00080.png")).size / 1024).toFixed(0)} KB each)`);

async function run(fps, secs = 6) {
  return p.evaluate(async ({ fps, secs, FOLDER }) => {
    const bd = await import("/web/core/backdrop.js");
    bd.forgetSequences();
    const c = document.createElement("canvas"); c.width = 960; c.height = 512;
    const gfx = { ctx: c.getContext("2d", { willReadFrequently: true }), store: {}, now: 0, dpr: 1,
      params: { bgEnabled: true, bgSource: "sequence", bgFolder: FOLDER, bgFps: fps, bgLoop: true, bgDim: 0, bgVignette: 0, bgPulse: 0, bgFit: "stretch" } };
    const rect = { x: 0, y: 0, w: 960, h: 512 };
    const log = []; const t0 = performance.now();
    await new Promise(done => {
      const tick = () => {
        const now = performance.now(), t = (now - t0) / 1000;
        gfx.now = now;
        const drew = bd.drawBackdrop(gfx, rect, { currentTime: t, playing: true, freq: new Uint8Array(1024), sampleRate: 48000 });
        const d = gfx.ctx.getImageData(955, 3, 1, 1).data;
        log.push({ t, target: gfx.store.bdSeqIndex, shown: drew ? d[0] + d[1] * 256 - 1 : -1 });
        if (t < secs) requestAnimationFrame(tick); else done();
      };
      requestAnimationFrame(tick);
    });
    return { log, cache: bd._frameCacheSize(), cap: bd.FRAME_CACHE };
  }, { fps, secs, FOLDER });
}

const stats = (log, n) => {
  const L = log.filter(x => x.t > 0.5 && x.shown >= 0);
  // Linear position, so a loop wrap is not a step back.
  const lin = []; let laps = 0, prevT = -1;
  for (const x of L) { if (x.target < prevT - n / 2) laps++; prevT = x.target;
    let s = x.shown + laps * n; if (s - (x.target + laps * n) > n / 2) s -= n; lin.push({ T: x.target + laps * n, S: s }); }
  const ahead = lin.filter(x => x.S > x.T).length;
  let back = 0; for (let i = 1; i < lin.length; i++) if (lin[i].S < lin[i - 1].S) back++;
  const exact = lin.filter(x => x.S === x.T).length / lin.length;
  const lags = lin.map(x => x.T - x.S);
  return { draws: lin.length, ahead, back, exact, meanLag: lags.reduce((a, b2) => a + b2, 0) / lags.length, maxLag: Math.max(...lags) };
};

// The idle demo's transport between its throttled ticks: it used to reset to
// 0:00 / paused on every other frame, which flicked a sequence background back
// to its first frames.
const D = await p.evaluate(async () => {
  const { AudioEngine } = await import("/web/core/audio-engine.js");
  const e = new AudioEngine(null, { duration: 0, stereo: true });
  e.demo = true;
  const seen = [];
  for (let t = 1000; t < 3000; t += 16) { const s = e.update(t); seen.push({ ct: s.currentTime, pl: s.playing, demo: s.demo }); }
  const after = seen.slice(10);
  return { zeros: after.filter(x => x.ct === 0).length, paused: after.filter(x => !x.pl).length,
           demo: after.every(x => x.demo === true), n: after.length };
});
ck("idle demo: the playhead never drops back to 0 between ticks", D.zeros === 0, `${D.zeros} of ${D.n} frames at 0`);
ck("idle demo: never reported as paused between ticks", D.paused === 0, `${D.paused} of ${D.n}`);
ck("idle demo: flagged, so backgrounds use their own smooth clock", D.demo);

const r12 = await run(12), r24 = await run(24), r30 = await run(30), r60 = await run(60);
const s12 = stats(r12.log, N), s24 = stats(r24.log, N), s30 = stats(r30.log, N), s60 = stats(r60.log, N);
for (const [f, s] of [[12, s12], [24, s24], [30, s30], [60, s60]])
  console.log(`  ${f} fps: ${s.draws} draws, ${(s.exact * 100).toFixed(0)}% exact, mean lag ${s.meanLag.toFixed(1)}, max lag ${s.maxLag}`);

ck("never shows a frame from ahead of the song", s12.ahead + s24.ahead + s30.ahead + s60.ahead === 0, `${s12.ahead}/${s24.ahead}/${s30.ahead}/${s60.ahead}`);
ck("never steps back to an older frame", s12.back + s24.back + s30.back + s60.back === 0, `${s12.back}/${s24.back}/${s30.back}/${s60.back}`);
ck("at 12 fps the shown frame is the right one", s12.exact > 0.9, `${(s12.exact * 100).toFixed(0)}%`);
ck("faster than this machine decodes: frames are dropped, not delayed", s30.meanLag < 8, `30 fps: mean lag ${s30.meanLag.toFixed(1)} frames`);
// 60 fps of full-HD PNGs is beyond this machine. The first version queued
// every frame and fell further and further behind, holding an early frame
// for seconds (mean lag 27, worst 96 frames here); it must stay close.
ck("…even far beyond it (60 fps): stays close behind the song", s60.meanLag < 12 && s60.maxLag < 48, `60 fps: mean lag ${s60.meanLag.toFixed(1)} frames, max ${s60.maxLag}`);
ck("the frame cache stays bounded", r60.cache <= r60.cap, `${r60.cache} ≤ ${r60.cap}`);
ck("no page errors", errs.length === 0, errs.join(" | "));

fs.rmSync(dir, { recursive: true, force: true });
await b.close();
console.log(`\n${PASS} passed, ${FAIL} failed`);
process.exit(FAIL ? 1 : 0);
