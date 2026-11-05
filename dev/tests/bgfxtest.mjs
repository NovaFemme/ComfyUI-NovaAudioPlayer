/**
 * bgfxtest.mjs — the optional image-sequence and background effects:
 * Ping-pong, Blend between frames, Next frame on each beat, Ken Burns.
 *
 * Every one is off by default, and each is checked against the canvas:
 *   - Ping-pong runs 0 … n-1 … 1 instead of wrapping to 0.
 *   - Blend crossfades: halfway between a white and a black frame is grey.
 *   - Beat step advances one frame per kick, and holds in silence.
 *   - Ken Burns moves a still picture and each sequence frame over time.
 *
 *   python3 dev/devserver.py --port 8731 &
 *   node dev/tests/bgfxtest.mjs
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

const TAG = Date.now().toString(36);
const NUM = `bgfx-num-${TAG}`, BW = `bgfx-bw-${TAG}`, STILL = `bgfx-still-${TAG}.png`;
const roots = await p.evaluate(() => fetch("/nova_player/backgrounds").then(r => r.json()));
const folder = roots.folder, seqFolder = roots.seqFolder;     // pictures / image sequences
const made = await p.evaluate(() => {
  const mk = (fn, w = 64, h = 36) => { const c = document.createElement("canvas"); c.width = w; c.height = h; fn(c.getContext("2d"), w, h); return c.toDataURL("image/png").split(",")[1]; };
  const num = []; for (let i = 0; i < 30; i++) num.push(mk(x => { x.fillStyle = `rgb(${i * 8},90,160)`; x.fillRect(0, 0, 64, 36); }));
  const bw = []; for (let i = 0; i < 10; i++) bw.push(mk(x => { x.fillStyle = i % 2 ? "#000" : "#fff"; x.fillRect(0, 0, 64, 36); }));
  const still = mk((x, w, h) => { for (let i = 0; i < 32; i++) { x.fillStyle = i % 2 ? "#0040ff" : "#ff2000"; x.fillRect(i * 10, 0, 10, h); } }, 320, 180);
  return { num, bw, still };
});
const write = (dir, list) => { fs.mkdirSync(dir, { recursive: true }); list.forEach((png, i) => fs.writeFileSync(path.join(dir, String(i + 1).padStart(5, "0") + ".png"), Buffer.from(png, "base64"))); };
write(path.join(seqFolder, NUM), made.num);
write(path.join(seqFolder, BW), made.bw);
fs.writeFileSync(path.join(folder, STILL), Buffer.from(made.still, "base64"));

const R = await p.evaluate(async ({ NUM, BW, STILL }) => {
  const bd = await import("/web/core/backdrop.js");
  const { defaultParams } = await import("/web/renderers/registry.js");
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const c = document.createElement("canvas"); c.width = 160; c.height = 90;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const rect = { x: 0, y: 0, w: 160, h: 90 };
  const base = { bgEnabled: true, bgDim: 0, bgVignette: 0, bgPulse: 0, bgFit: "stretch" };
  const quiet = new Uint8Array(1024), loud = new Uint8Array(1024).map((_, i) => (i < 10 ? 250 : 40));
  const px = (x = 80, y = 45) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)];
  // Draw at a fixed song time until the wanted frame(s) are decoded.
  const at = async (gfx, t, ok) => {
    for (let i = 0; i < 80; i++) {
      gfx.now += 16; bd.drawBackdrop(gfx, rect, { currentTime: t, playing: true, freq: quiet, sampleRate: 48000 });
      if (ok(gfx.store)) return true;
      await sleep(25);
    }
    return false;
  };
  const out = {};
  const d = defaultParams("halo");
  out.defaultsOff = !d.bgPingPong && !d.bgBlend && !d.bgBeatStep && !d.bgKenBurns;
  out.fpsMin = (await import("/web/renderers/registry.js")).paramSchema("halo").bgFps.min;

  // -- ping-pong -----------------------------------------------------------------
  { const gfx = { ctx, store: {}, now: 0, dpr: 1, params: { ...base, bgSource: "sequence", bgFolder: NUM, bgFps: 10, bgLoop: true, bgPingPong: true } };
    const idx = [];
    for (const t of [0.5, 2.9, 3.5, 5.7, 6.1]) { gfx.store = {}; await at(gfx, t, s => s.bdSeqShown === Math.floor(t * 10 + 1e-6)); idx.push(gfx.store.bdSeqIndex); }
    out.pp = idx;
    gfx.store = {}; await at(gfx, 3.5, s => s.bdSeqShown === 35); out.ppRed = px()[0];
    gfx.params.bgPingPong = false; gfx.store = {}; await at(gfx, 3.5, s => s.bdSeqShown === 35); out.wrapIdx = gfx.store.bdSeqIndex; }

  // -- blend -----------------------------------------------------------------------
  { const gfx = { ctx, store: {}, now: 0, dpr: 1, params: { ...base, bgSource: "sequence", bgFolder: BW, bgFps: 2, bgLoop: true, bgBlend: true } };
    await at(gfx, 0.25, s => s.bdSeqNext); out.blendMid = px();
    gfx.store = {}; await at(gfx, 0.05, s => s.bdSeqNext); out.blendStart = px();
    gfx.params.bgBlend = false; gfx.store = {}; await at(gfx, 0.25, s => s.bdSeqShown === 0); out.noBlend = px(); }

  // -- move on the beat -----------------------------------------------------------
  // Kicks 0.5 s apart (120 bpm). The position is sampled every 1/60 s.
  const beatRun = (params, pattern) => {
    const gfx = { ctx, store: {}, now: 0, dpr: 1, params: { ...base, bgSource: "sequence", bgFolder: NUM, bgLoop: true, bgBeatStep: true, ...params } };
    let t = 0; const trace = [];
    const step = (freq, n, playing = true) => { for (let i = 0; i < n; i++) { gfx.now += 1000 / 60; if (playing) t += 1 / 60;
      bd.drawBackdrop(gfx, rect, { currentTime: t, playing, freq, sampleRate: 48000 }); trace.push(gfx.store.bdSeqPos); } };
    pattern(step, gfx);
    return { trace, store: gfx.store };
  };
  const kicks = (step, n) => { for (let k = 0; k < n; k++) { step(loud, 6); step(quiet, 24); } };
  { // A video clip at 24 fps, default speed between beats (35 %).
    const r = beatRun({ bgFps: 24 }, (step, gfx) => { step(quiet, 60); gfx.mark = gfx.store.bdBeats || 0; kicks(step, 12); gfx.after = gfx.store.bdBeats || 0; });
    const tr = r.trace, n0 = 60;
    out.beatCount = r.store.bdBeats;
    out.beatIv = r.store.bdBeatIv;
    // Over the 12 kicks (6 s) it moves about as far as 24 fps would.
    out.beatDist = tr[tr.length - 1] - tr[n0];
    // Within a beat: speed just after the kick vs. late in the gap.
    const v = (i, k = 4) => (tr[i + k] - tr[i]) * 60 / k;
    const last = n0 + 30 * 10;                      // the 11th kick
    out.beatFast = v(last + 1); out.beatSlow = v(last + 22);
    out.beatMono = tr.every((x, i) => i === 0 || x >= tr[i - 1] - 1e-9);
    // The largest single-frame jump: no sudden leaps.
    out.beatMaxStep = Math.max(...tr.slice(n0).map((x, i, a) => i ? x - a[i - 1] : 0));
  }
  { // Beats stop: never freezes, speeds up to the normal rate.
    const r = beatRun({ bgFps: 24, bgBeatRest: 0 }, step => { step(quiet, 60); kicks(step, 6); step(quiet, 180); });
    const tr = r.trace, e = tr.length - 1;
    out.gapSpeed = (tr[e] - tr[e - 30]) * 2;          // frames/s over the last 0.5 s
    out.gapMoved = tr[e] - tr[e - 150] > 10;
  }
  { // A slow set of stills (1 fps): still one frame per beat.
    const r = beatRun({ bgFps: 1, bgBeatRest: 0 }, step => { step(quiet, 60); kicks(step, 8); });
    out.slowPos = r.trace[r.trace.length - 1];
  }
  { // Paused: holds.
    const r = beatRun({ bgFps: 24 }, step => { step(quiet, 30); kicks(step, 4); step(quiet, 60, false); });
    const tr = r.trace; out.pauseHeld = tr[tr.length - 1] === tr[tr.length - 50];
  }

  // -- Ken Burns -------------------------------------------------------------------
  const still = async (kb) => {
    const gfx = { ctx, store: {}, now: 0, dpr: 1, params: { ...base, bgSource: "image", bgImage: STILL, bgKenBurns: kb, bgKenZoom: 0.2 } };
    await at(gfx, 0, () => bd.imageState(STILL) === "ready");
    const row = () => [...ctx.getImageData(0, 45, 160, 1).data].filter((_, i) => i % 4 === 0).join(",");
    for (let i = 0; i < 10; i++) { gfx.now += 100; bd.drawBackdrop(gfx, rect, { currentTime: 0, playing: true, freq: quiet }); }
    const a = row();
    for (let i = 0; i < 50; i++) { gfx.now += 100; bd.drawBackdrop(gfx, rect, { currentTime: 0, playing: true, freq: quiet }); }
    return a !== row();
  };
  out.kbMoves = await still(true); out.kbOffStill = !(await still(false));
  { const gfx = { ctx, store: {}, now: 0, dpr: 1, params: { ...base, bgFit: "cover", bgSource: "sequence", bgFolder: NUM, bgFps: 1, bgLoop: true, bgKenBurns: true, bgKenZoom: 0.3 } };
    await at(gfx, 0.1, s => s.bdSeqShown === 0); const a = gfx.store.bdSeqFrac;
    const edgeA = px(2, 2);
    await at(gfx, 0.9, s => s.bdSeqShown === 0); const b2 = gfx.store.bdSeqFrac;
    out.kbFrac = [a, b2]; out.kbNoEdge = px(2, 2)[0] > 0 || px(2, 2)[2] > 0; out.kbEdgeA = edgeA; }
  return out;
}, { NUM, BW, STILL });

fs.rmSync(path.join(seqFolder, NUM), { recursive: true, force: true });
fs.rmSync(path.join(seqFolder, BW), { recursive: true, force: true });
fs.rmSync(path.join(folder, STILL), { force: true });
await b.close();

const J = JSON.stringify;
ck("all four are off by default", R.defaultsOff);
ck("Playback fps goes down to 0.1 (a few images, seconds each)", R.fpsMin === 0.1, String(R.fpsMin));
ck("ping-pong runs forward then back: 5, 29, 23, 1, 3 at 10 fps of 30", J(R.pp) === J([5, 29, 23, 1, 3]), J(R.pp));
ck("…and draws that frame", Math.abs(R.ppRed - 23 * 8) <= 2, `red ${R.ppRed}`);
ck("without it the loop wraps (3.5 s → 5)", R.wrapIdx === 5, String(R.wrapIdx));
ck("blend: halfway between white and black is grey", R.blendMid.every(v => v > 90 && v < 165), J(R.blendMid));
ck("…mostly the first frame early on", R.blendStart.every(v => v > 200), J(R.blendStart));
ck("…and a hard cut without it", R.noBlend.every(v => v > 250), J(R.noBlend));
ck("move on the beat: kicks are counted and the tempo measured (0.5 s)", R.beatCount >= 11 && Math.abs(R.beatIv - 0.5) < 0.06, `${R.beatCount} beats, ${R.beatIv?.toFixed(3)} s`);
ck("…moves about as far as Playback fps over the song (6 s × 24 fps ≈ 144)", R.beatDist > 115 && R.beatDist < 175, R.beatDist.toFixed(1));
ck("…surges after a beat, glides between beats", R.beatFast > 2.5 * R.beatSlow && R.beatSlow > 3, `${R.beatFast.toFixed(1)} → ${R.beatSlow.toFixed(1)} frames/s`);
ck("…never stands still between beats", R.beatSlow > 0);
ck("…only ever moves forward, without big leaps", R.beatMono && R.beatMaxStep < 3.5, `largest step ${R.beatMaxStep.toFixed(2)} frames`);
ck("…when the beats stop it keeps moving, back to the normal speed", R.gapMoved && R.gapSpeed > 18, `${R.gapSpeed.toFixed(1)} frames/s`);
ck("…a slow set of stills still changes on every beat", R.slowPos > 6 && R.slowPos < 10.5, R.slowPos.toFixed(2));
ck("…pausing holds it", R.pauseHeld);
ck("Ken Burns moves a still picture", R.kbMoves);
ck("…which stays still without it", R.kbOffStill);
ck("…moves through each sequence frame", R.kbFrac[0] < 0.2 && R.kbFrac[1] > 0.8, J(R.kbFrac));
ck("…without revealing the edges (cover)", R.kbNoEdge, J(R.kbEdgeA));
ck("no page errors", errs.length === 0, errs.join(" | "));
console.log(`\n${PASS} passed, ${FAIL} failed`);
process.exit(FAIL ? 1 : 0);
