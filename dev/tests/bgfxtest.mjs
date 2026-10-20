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
const folder = (await p.evaluate(() => fetch("/nova_player/backgrounds").then(r => r.json()))).folder;
const made = await p.evaluate(() => {
  const mk = (fn, w = 64, h = 36) => { const c = document.createElement("canvas"); c.width = w; c.height = h; fn(c.getContext("2d"), w, h); return c.toDataURL("image/png").split(",")[1]; };
  const num = []; for (let i = 0; i < 30; i++) num.push(mk(x => { x.fillStyle = `rgb(${i * 8},90,160)`; x.fillRect(0, 0, 64, 36); }));
  const bw = []; for (let i = 0; i < 10; i++) bw.push(mk(x => { x.fillStyle = i % 2 ? "#000" : "#fff"; x.fillRect(0, 0, 64, 36); }));
  const still = mk((x, w, h) => { for (let i = 0; i < 32; i++) { x.fillStyle = i % 2 ? "#0040ff" : "#ff2000"; x.fillRect(i * 10, 0, 10, h); } }, 320, 180);
  return { num, bw, still };
});
const write = (dir, list) => { fs.mkdirSync(dir, { recursive: true }); list.forEach((png, i) => fs.writeFileSync(path.join(dir, String(i + 1).padStart(5, "0") + ".png"), Buffer.from(png, "base64"))); };
write(path.join(folder, NUM), made.num);
write(path.join(folder, BW), made.bw);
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

  // -- beat step -----------------------------------------------------------------
  { const gfx = { ctx, store: {}, now: 0, dpr: 1, params: { ...base, bgSource: "sequence", bgFolder: NUM, bgFps: 24, bgLoop: true, bgBeatStep: true } };
    let t = 0; const step = (freq, n) => { for (let i = 0; i < n; i++) { gfx.now += 1000 / 60; t += 1 / 60; bd.drawBackdrop(gfx, rect, { currentTime: t, playing: true, freq, sampleRate: 48000 }); } };
    step(quiet, 120);
    const before = gfx.store.bdBeats || 0;
    for (let k = 0; k < 8; k++) { step(loud, 6); step(quiet, 24); }     // eight kicks, 0.5 s apart
    out.beats = (gfx.store.bdBeats || 0) - before;
    out.beatPos = gfx.store.bdSeqPos;
    const held = gfx.store.bdSeqPos; step(quiet, 120); out.beatHeld = gfx.store.bdSeqPos === held;
    out.beatIgnoresTime = t * 24 > 100 && gfx.store.bdSeqPos < 20; }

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

fs.rmSync(path.join(folder, NUM), { recursive: true, force: true });
fs.rmSync(path.join(folder, BW), { recursive: true, force: true });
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
ck("beat step: one frame per kick", R.beats >= 7 && Math.abs(R.beatPos - (R.beats - 1) - 1) < 1.01, `${R.beats} beats → position ${R.beatPos}`);
ck("…holds in silence", R.beatHeld);
ck("…and ignores the song clock and fps", R.beatIgnoresTime);
ck("Ken Burns moves a still picture", R.kbMoves);
ck("…which stays still without it", R.kbOffStill);
ck("…moves through each sequence frame", R.kbFrac[0] < 0.2 && R.kbFrac[1] > 0.8, J(R.kbFrac));
ck("…without revealing the edges (cover)", R.kbNoEdge, J(R.kbEdgeA));
ck("no page errors", errs.length === 0, errs.join(" | "));
console.log(`\n${PASS} passed, ${FAIL} failed`);
process.exit(FAIL ? 1 : 0);
