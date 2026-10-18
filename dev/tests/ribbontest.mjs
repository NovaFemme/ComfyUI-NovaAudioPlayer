/**
 * ribbontest.mjs — the Ribbon renderer (3D dotted wave), drawn in real
 * Chromium and read back.
 *
 *   python3 dev/devserver.py --port 8731 &
 *   node dev/tests/ribbontest.mjs [outDir]
 *
 * With an outDir it also writes ribbon-dark.png, ribbon-ice.png and a few
 * setting variations — a look at the view without opening ComfyUI.
 */
import pw from "./_pw.mjs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const OUT = process.argv[2] || null;
const BASE = process.env.NOVA_DEV_URL || "http://127.0.0.1:8731";
let PASS = 0, FAIL = 0;
const ck = (n, ok, d = "") => { ok ? PASS++ : FAIL++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "   " + d : ""}`); };

const b = await pw.chromium.launch();
const p = await b.newPage({ viewport: { width: 1000, height: 700 } });
const errs = []; p.on("pageerror", e => errs.push(e.message));
await p.goto(`${BASE}/dev/harness.html`, { waitUntil: "networkidle" });
await p.waitForFunction(() => window.__ready === true);

const R = await p.evaluate(async () => {
  const ribbon = (await import("/web/renderers/ribbon.js")).default;
  const { makeGfx } = await import("/web/core/gfx.js");
  const { resolvePalette } = await import("/web/core/color.js");
  const { fillDemoSignal } = await import("/web/core/idle-demo.js");
  const { RENDERER_IDS, defaultParams, supportsSequences, supportsBackdrop, paramSchema } = await import("/web/renderers/registry.js");
  const cfg = await (await fetch("/nova_player/config")).json();
  const pal = (theme, ov) => resolvePalette(cfg.themes, theme, "nova-dark", ov);
  const mkSig = () => {
    const bins = 2048;
    return { ready: true, hasData: true, playing: true, binCount: bins, fftSize: 4096, sampleRate: 48000,
      freq: new Uint8Array(bins), freqDb: new Float32Array(bins),
      timeL: new Float32Array(4096), timeR: new Float32Array(4096), levelL: 0, levelR: 0 };
  };
  const newCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  const P = (o = {}) => ({ ...defaultParams("ribbon"), ...o });
  function run(o = {}, { theme = "nova-dark", seconds = 3, fps = 60, W = 1200, H = 420, palette = null, backdrop = false } = {}) {
    const cv = newCanvas(W, H), ctx = cv.getContext("2d"), store = {}, sig = mkSig(), rect = { x: 0, y: 0, w: W, h: H };
    const params = P(o), pl = palette || pal(theme);
    let n = 0; const t0 = performance.now();
    for (let t = 0; t <= seconds; t += 1 / fps, n++) {
      fillDemoSignal(sig, t);
      const g = makeGfx({ ctx, palette: pl, params, store, now: t * 1000 });
      g.backdrop = backdrop;
      if (backdrop) { ctx.fillStyle = "#00ff00"; ctx.fillRect(0, 0, W, H); }
      ribbon.frame(g, rect, sig);
    }
    return { cv, store, ms: (performance.now() - t0) / n };
  }
  function extent(cv) {
    const { width: W, height: H } = cv, d = cv.getContext("2d").getImageData(0, 0, W, H).data;
    let x0 = W, x1 = 0, y0 = H, y1 = 0, n = 0, rs = 0, gs = 0, bs = 0, left = [0, 0, 0, 0], right = [0, 0, 0, 0];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, sum = d[i] + d[i + 1] + d[i + 2];
      if (sum > 150) {
        n++; rs += d[i]; gs += d[i + 1]; bs += d[i + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        const side = x < W * 0.3 ? left : x > W * 0.7 ? right : null;
        if (side) { side[0] += d[i]; side[1] += d[i + 1]; side[2] += d[i + 2]; side[3]++; }
      }
    }
    const avg = s => s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]].map(Math.round) : [0, 0, 0];
    return { w: x1 - x0, h: y1 - y0, n, r: rs / n, g: gs / n, b: bs / n, left: avg(left), right: avg(right) };
  }
  const diff = (a, b2) => {
    const A = a.getContext("2d").getImageData(0, 0, a.width, a.height).data, B = b2.getContext("2d").getImageData(0, 0, a.width, a.height).data;
    let n = 0; for (let i = 0; i < A.length; i += 4) if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) > 60) n++;
    return n;
  };

  const out = {};
  out.registered = RENDERER_IDS.includes("ribbon");
  out.seq = supportsSequences("ribbon"); out.bg = supportsBackdrop("ribbon");
  out.nParams = Object.keys(ribbon.params).length;
  out.bgParamsMerged = "bgEnabled" in paramSchema("ribbon");

  const dark = run();
  out.pngDark = dark.cv.toDataURL("image/png");
  out.pngIce = run({}, { theme: "nova-ice" }).cv.toDataURL("image/png");
  out.ms = dark.ms;
  const e = extent(dark.cv);
  out.extent = e;
  // missing role → magenta
  { const d = dark.cv.getContext("2d").getImageData(0, 0, 1200, 420).data; let m = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 240 && d[i + 1] < 20 && d[i + 2] > 240) m++; out.magenta = m; }

  // moves over time
  { const a = run({}, { seconds: 2 }).cv, c = run({}, { seconds: 2.5 }).cv; out.moves = diff(a, c); }
  // frame-rate independent phase
  out.ph30 = run({}, { fps: 30, seconds: 2 }).store.phase; out.ph144 = run({}, { fps: 144, seconds: 2 }).store.phase;
  // settings do their job
  out.strands4 = extent(run({ strands: 4, glow: 0 }).cv).n; out.strands30 = extent(run({ strands: 30, glow: 0 }).cv).n;
  out.hLow = extent(run({ height: 0.25 }).cv).h; out.hHigh = extent(run({ height: 1 }).cv).h;
  out.dot1 = extent(run({ dotSize: 0.6, glow: 0 }).cv).n; out.dot4 = extent(run({ dotSize: 4, glow: 0 }).cv).n;
  out.mirrorDiff = diff(run({ layout: "spread" }).cv, run({ layout: "mirror" }).cv);
  out.twistDiff = diff(run({ twist: 0 }).cv, run({ twist: 1.5 }).cv);
  out.tiltDiff = diff(run({ tilt: 0 }).cv, run({ tilt: 60 }).cv);
  out.wavesDiff = diff(run({ waves: 2 }).cv, run({ waves: 10 }).cv);
  out.glowN0 = extent(run({ glow: 0 }).cv).n; out.glowN1 = extent(run({ glow: 1 }).cv).n;
  // silence: resting motion only
  { const cv = newCanvas(600, 300), ctx = cv.getContext("2d"), store = {}, sig = mkSig(), params = P({ idle: 0 });
    const draw = t => ribbon.frame(makeGfx({ ctx, palette: pal("nova-dark"), params, store, now: t * 1000 }), { x: 0, y: 0, w: 600, h: 300 }, sig);
    for (let t = 0; t < 2; t += 1 / 60) { fillDemoSignal(sig, t); draw(t); }
    sig.freq.fill(0); sig.freqDb.fill(-Infinity); sig.levelL = sig.levelR = 0;
    for (let t = 2; t < 6; t += 1 / 60) draw(t);
    out.silenceMax = Math.max(...store.energy); out.silenceH = extent(cv).h; }
  // background: no opaque fill when a backdrop is drawn
  { const r = run({}, { backdrop: true, W: 400, H: 200 }); const d = r.cv.getContext("2d").getImageData(2, 2, 1, 1).data; out.bgCorner = [...d.slice(0, 3)]; }
  // colours are roles
  { const green = pal("nova-dark", { roles: { "ribbon.left": "#00ff40", "ribbon.mid": "#00ff40", "ribbon.right": "#00ff40" } });
    const g = extent(run({}, { palette: green }).cv); out.greenG = g.g; out.greenR = g.r; }
  // robustness
  try {
    for (const [w, h] of [[81, 41], [2400, 90], [90, 900], [1, 1]]) run({}, { W: w, H: h, seconds: 0.2 });
    run({ strands: 40, spacing: 3, dotSize: 5, glow: 1 }, { W: 1600, H: 600, seconds: 0.2 });
    const cv = newCanvas(100, 100), ctx = cv.getContext("2d"), s = {}, rect = { x: 0, y: 0, w: 100, h: 100 };
    const g = now => makeGfx({ ctx, palette: pal("nova-dark"), params: {}, store: s, now });
    ribbon.frame(g(0), rect, { ready: false });
    ribbon.frame(g(10), rect, { ...mkSig(), binCount: 1024, sampleRate: 44100, freq: new Uint8Array(1024), freqDb: null });
    ribbon.dispose({ store: s });
    ribbon.frame(g(20), rect, mkSig());
    out.threw = null;
  } catch (err) { out.threw = String(err && err.stack || err).split("\n").slice(0, 2).join(" "); }
  // previews
  out.variants = {
    mirror: run({ layout: "mirror" }).cv.toDataURL("image/png"),
    twisted: run({ twist: 1.2, tilt: 35, strands: 24 }).cv.toDataURL("image/png"),
    flat: run({ twist: 0, tilt: 0, depth: 0 }).cv.toDataURL("image/png"),
    node: run({}, { W: 900, H: 360, seconds: 4 }).cv.toDataURL("image/png"),
  };
  return out;
});
await b.close();

if (OUT) {
  const save = (name, url) => writeFileSync(join(OUT, name), Buffer.from(url.split(",")[1], "base64"));
  save("ribbon-dark.png", R.pngDark); save("ribbon-ice.png", R.pngIce);
  for (const [k, v] of Object.entries(R.variants)) save(`ribbon-${k}.png`, v);
}
const e = R.extent;
ck("registered in the view list", R.registered);
ck("decorative: sequences and background image", R.seq && R.bg && R.bgParamsMerged);
ck("no missing colour role (magenta)", R.magenta === 0, `${R.magenta} px`);
ck("draws a wave across most of the width", e.w > 1200 * 0.85, `${e.w}px wide`);
ck("…with real height", e.h > 420 * 0.35, `${e.h}px tall`);
ck("colour runs left → right (purple to pale yellow)", R.extent.left[2] > R.extent.left[1] && R.extent.right[1] > R.extent.left[1] + 40,
   `left ${R.extent.left} right ${R.extent.right}`);
ck("moves over time", R.moves > 2000, `${R.moves} px changed`);
// The 30 fps loop can stop one frame short of t = 2 s (float steps): allow one frame.
ck("wave phase is frame-rate independent", Math.abs(R.ph30 - R.ph144) < 0.08, `${R.ph30.toFixed(3)} vs ${R.ph144.toFixed(3)}`);
ck("Strands adds dots", R.strands30 > R.strands4 * 2, `${R.strands4} → ${R.strands30}`);
ck("Wave height makes it taller", R.hHigh > R.hLow * 1.6, `${R.hLow} → ${R.hHigh}`);
ck("Dot size makes dots bigger", R.dot4 > R.dot1 * 2, `${R.dot1} → ${R.dot4}`);
ck("Layout Mirror changes the shape", R.mirrorDiff > 3000, `${R.mirrorDiff} px`);
ck("Twist changes the shape", R.twistDiff > 3000, `${R.twistDiff} px`);
ck("Tilt changes the shape", R.tiltDiff > 3000, `${R.tiltDiff} px`);
ck("Wave cycles changes the shape", R.wavesDiff > 3000, `${R.wavesDiff} px`);
ck("Glow adds a halo round the dots", R.glowN1 > R.glowN0, `${R.glowN0} → ${R.glowN1}`);
ck("silence settles (energy decays)", R.silenceMax < 0.08, R.silenceMax.toFixed(3));
ck("…and with Resting motion 0 the ribbon lies nearly flat", R.silenceH < 60, `${R.silenceH}px`);
ck("no opaque fill over a background image", R.bgCorner[1] > 200 && R.bgCorner[0] < 60, String(R.bgCorner));
ck("wave colours come from the colour roles", R.greenG > 150 && R.greenR < 80, `g ${Math.round(R.greenG)} r ${Math.round(R.greenR)}`);
ck("odd sizes, missing data and dispose do not throw", R.threw === null, R.threw || "");
ck(`frame time ${R.ms.toFixed(2)} ms at 1200×420 (informational, headless)`, R.ms < 40);
ck("no page errors", errs.length === 0, errs.join(" | "));
console.log(`\n${PASS} passed, ${FAIL} failed`);
process.exit(FAIL ? 1 : 0);
