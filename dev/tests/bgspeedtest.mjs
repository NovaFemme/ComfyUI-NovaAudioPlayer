/**
 * bgspeedtest.mjs — "Speed follows music" for image-sequence backgrounds, and
 * priming the first frame before a video recording starts.
 *
 * Drives drawBackdrop with a steady song clock and a loud or a quiet signal,
 * and reads how far the sequence got. At ±0 % it must be exactly song time ×
 * fps; with the slider up, music louder than the song's recent average runs
 * faster and quieter music slower, never beyond the set percentage; a paused song holds; a seek lands back on
 * time × fps.
 *
 *   python3 dev/devserver.py --port 8731 &
 *   node dev/tests/bgspeedtest.mjs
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

const FOLDER = `bgspeed-${Date.now().toString(36)}`, N = 400;
const folder = (await p.evaluate(() => fetch("/nova_player/backgrounds").then(r => r.json()))).seqFolder;
const dir = path.join(folder, FOLDER);
fs.mkdirSync(dir, { recursive: true });
const png = await p.evaluate(() => { const c = document.createElement("canvas"); c.width = 32; c.height = 18;
  c.getContext("2d").fillRect(0, 0, 32, 18); return c.toDataURL("image/png").split(",")[1]; });
for (let i = 1; i <= N; i++) fs.writeFileSync(path.join(dir, String(i).padStart(5, "0") + ".png"), Buffer.from(png, "base64"));

const R = await p.evaluate(async ({ FOLDER }) => {
  const bd = await import("/web/core/backdrop.js");
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const c = document.createElement("canvas"); c.width = 200; c.height = 100;
  const rect = { x: 0, y: 0, w: 200, h: 100 };
  const loudFreq = new Uint8Array(1024).map((_, i) => (i < 10 ? 250 : 40));
  const quietFreq = new Uint8Array(1024);
  // Warm the folder list and cache once.
  const P = react => ({ bgEnabled: true, bgSource: "sequence", bgFolder: FOLDER, bgFps: 24, bgLoop: false,
                        bgFpsReact: react, bgDim: 0, bgVignette: 0, bgPulse: 0 });
  const g0 = { ctx: c.getContext("2d"), params: P(0), store: {}, now: 0, dpr: 1 };
  for (let i = 0; i < 40; i++) { g0.now += 16; bd.drawBackdrop(g0, rect, { currentTime: 0, playing: true, freq: quietFreq }); await sleep(10); }

  // Play 4 s of song at 60 draws/s with a given signal; return the frame reached.
  const play = (react, loud, secs = 4, from = 0) => {
    const gfx = { ctx: c.getContext("2d"), params: P(react), store: {}, now: 0, dpr: 1 };
    const sig = { currentTime: from, playing: true, freq: loud ? loudFreq : quietFreq,
                  levelL: loud ? 0.9 : 0.02, levelR: loud ? 0.9 : 0.02, sampleRate: 48000 };
    // Ten seconds of "average" music first: speed is judged against the song's
    // own recent level, so loud must mean louder than that, quiet quieter.
    for (let i = 0; i < 600; i++) { gfx.now += 1000 / 60;
      bd.drawBackdrop(gfx, rect, { ...sig, freq: (i % 30) < 10 ? loudFreq : quietFreq, levelL: 0.45, levelR: 0.45 }); }
    const startPos = gfx.store.bdPos ?? sig.currentTime * 24;
    const start = sig.currentTime;
    for (let i = 0; i < secs * 60; i++) {
      gfx.now += 1000 / 60; sig.currentTime += 1 / 60;
      // Loud music pulses (kick drums), so the follower keeps seeing hits.
      if (loud) sig.freq = (i % 30) < 10 ? loudFreq : quietFreq;
      bd.drawBackdrop(gfx, rect, sig);
    }
    return { idx: gfx.store.bdSeqIndex, pos: gfx.store.bdPos, startPos, rate: gfx.store.bdRate, store: gfx.store, sig, gfx, songDelta: sig.currentTime - start };
  };
  const out = {};
  const off = play(0, true);
  out.offIdx = off.idx; out.offExpected = Math.floor(off.sig.currentTime * 24 + 1e-6);
  const loud = play(40, true), quiet = play(40, false);
  out.loudFrames = loud.pos - loud.startPos; out.quietFrames = quiet.pos - quiet.startPos;
  out.base = loud.songDelta * 24;
  out.loudRate = loud.rate; out.quietRate = quiet.rate;
  const max = play(10, true), maxQ = play(10, false);
  out.cap = { hi: max.rate, lo: maxQ.rate };
  // Pause: the song clock stops; the position must not move.
  { const r = play(40, true, 1); const before = r.store.bdPos;
    for (let i = 0; i < 60; i++) { r.gfx.now += 16; bd.drawBackdrop(r.gfx, rect, r.sig); }
    out.pausedMoved = r.store.bdPos - before; }
  // Seek: jump the song to 10 s; the position lands on 10 × 24.
  { const r = play(40, true, 1); r.sig.currentTime = 10; r.gfx.now += 16; bd.drawBackdrop(r.gfx, rect, r.sig);
    out.seekPos = r.store.bdPos; }
  // Priming: resolves true once the first frame is decoded.
  bd.forgetSequences();
  const t0 = performance.now();
  out.primed = await bd.primeBackdrop(P(0), 640, 360, 0);
  out.primeMs = Math.round(performance.now() - t0);
  out.primeNoBg = await bd.primeBackdrop({ bgEnabled: false }, 640, 360);
  out.primeMissing = await bd.primeBackdrop({ ...P(0), bgFolder: "nope-not-here" }, 640, 360, 0, 600);
  return out;
}, { FOLDER });

fs.rmSync(dir, { recursive: true, force: true });
await b.close();

const r2 = v => (typeof v === "number" ? v.toFixed(2) : String(v));
ck("at ±0 % the frame is exactly song time × fps", R.offIdx === R.offExpected, `${R.offIdx} vs ${R.offExpected}`);
ck("loud music speeds the sequence up", R.loudFrames > R.base * 1.1, `${r2(R.loudFrames)} frames vs ${r2(R.base)} at the set rate (rate ${r2(R.loudRate)})`);
ck("quiet music slows it down", R.quietFrames < R.base * 0.9, `${r2(R.quietFrames)} frames (rate ${r2(R.quietRate)})`);
ck("never beyond the set percentage (±10 %)", R.cap.hi <= 1.1 + 1e-9 && R.cap.lo >= 0.9 - 1e-9, `rates ${r2(R.cap.lo)} … ${r2(R.cap.hi)}`);
ck("a paused song holds the frame", Math.abs(R.pausedMoved) < 1e-9, r2(R.pausedMoved));
ck("a seek lands back on time × fps", Math.abs(R.seekPos - 240) < 1e-6, r2(R.seekPos));
ck("priming waits for the first frame", R.primed === true, `${R.primeMs} ms`);
ck("…returns at once with no background", R.primeNoBg === true);
ck("…and gives up on a missing folder without hanging", R.primeMissing === false);
ck("no page errors", errs.length === 0, errs.join(" | "));
console.log(`\n${PASS} passed, ${FAIL} failed`);
process.exit(FAIL ? 1 : 0);
