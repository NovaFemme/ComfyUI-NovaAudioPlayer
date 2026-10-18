/**
 * bgtest.mjs — background images behind decorative views, end to end.
 *
 * Section only on views that opt in → off by default → the folder listing →
 * choosing an image switches it on and paints it behind Halo → blur, darken
 * and the bass zoom pulse change the picture → a bad or missing name does not
 * break the view → turning it off restores Halo's own background → a recorded
 * sequence carries the background settings.
 *
 *   python3 dev/devserver.py --port 8731 &
 *   node dev/tests/bgtest.mjs
 *
 * The test image is written into the devserver's backgrounds folder (a temp
 * folder unless NOVA_BACKGROUNDS_DIR is set) and removed afterwards.
 */
import fs from "node:fs";
import path from "node:path";
import pw from "./_pw.mjs";

const BASE = process.env.NOVA_DEV_URL || "http://127.0.0.1:8731";
let PASS = 0, FAIL = 0;
const ck = (n, ok, d = "") => { ok ? PASS++ : FAIL++; console.log(`  ${ok ? "PASS" : "FAIL"}  ${n}${d ? "   " + d : ""}`); };

const b = await pw.chromium.launch();
const p = await b.newPage({ viewport: { width: 1300, height: 1000 } });
const errs = []; p.on("pageerror", e => errs.push(e.message));
await p.goto(`${BASE}/dev/harness-vuenode.html`, { waitUntil: "networkidle" });
await p.waitForFunction(() => window.__ready === true);

// A striped test picture: red/blue vertical bars, so zoom and blur both show.
const IMG = `bgtest-${Date.now().toString(36)}.png`;
const made = await p.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = 320; c.height = 180;
  const x = c.getContext("2d");
  for (let i = 0; i < 16; i++) { x.fillStyle = i % 2 ? "#0040ff" : "#ff2000"; x.fillRect(i * 20, 0, 20, 180); }
  const list = await fetch("/nova_player/backgrounds").then(r => r.json());
  return { folder: list.folder, png: c.toDataURL("image/png").split(",")[1] };
});
ck("the listing reports its folder", !!made.folder, made.folder);
const imgPath = path.join(made.folder, IMG);
fs.mkdirSync(made.folder, { recursive: true });
fs.writeFileSync(imgPath, Buffer.from(made.png, "base64"));

const R = await p.evaluate(async (IMG) => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const h = window.__host, ctl = h.panel.controller;
  const sec = () => h.element.querySelector('details[data-section="background"]');
  const show = view => { h.state.viewMode = view; h.panel.refresh(); };
  // fx, fy: fractions of the visualiser's own rectangle, not the canvas.
  const px = (fx, fy) => {
    const c = h.canvas, L = h._layout(), k = c.width / h._cssW;
    const d = c.getContext("2d").getImageData(Math.round((L.wfX + L.totalW * fx) * k),
                                              Math.round((L.wfTop + L.wfH * fy) * k), 1, 1).data;
    return [d[0], d[1], d[2]];
  };
  const frame = async (ms = 250) => { h.markDirty(); await sleep(ms); };
  const out = {};
  try {
    await h.engine.play();
    if (!h.state.panelOpen) h._togglePanel();

    // -- who gets it --------------------------------------------------------
    show("waveform"); await sleep(150);
    out.waveformHasSection = !!sec();
    show("halo"); await sleep(400);
    out.haloHasSection = !!sec();
    out.settingsHasNoBgRows = ![...h.element.querySelectorAll('details[data-section="settings"] label')]
      .some(l => /background|Bass zoom|Blur/i.test(l.textContent));
    out.defaultOff = h.paramsFor("halo").bgEnabled === false && h.paramsFor("halo").bgImage === "";
    await frame(); out.cornerOff = px(0.02, 0.05);

    // -- the list ------------------------------------------------------------
    sec().open = true;
    sec().querySelector("button[aria-label='Refresh image list']").click();
    await sleep(400);
    const pick = sec().querySelector("select.nova-bg__pick");
    out.listed = [...pick.options].some(o => o.value === IMG);
    out.folderHint = sec().querySelector(".nova-seq__folder")?.textContent || "";
    out.effectsDimmed = sec().querySelector(".nova-bg__effects").classList.contains("nova-bg__off");

    // Steady picture for pixel checks: no motion, no darkening.
    for (const [k, v] of Object.entries({ bgPulse: 0, bgDim: 0, bgVignette: 0, bgDrift: 0, bgShake: 0, bgFlash: 0 }))
      ctl.setParam("halo", k, v);

    // -- choosing an image turns it on ---------------------------------------
    pick.value = IMG; pick.dispatchEvent(new Event("change"));
    out.enabledByPick = h.paramsFor("halo").bgEnabled === true;
    await sleep(600); await frame();
    out.state = ctl.bgImageState(IMG);
    out.cornerOn = px(0.02, 0.05);
    out.effectsLit = !sec().querySelector(".nova-bg__effects").classList.contains("nova-bg__off");

    // -- blur and darken change the picture ----------------------------------
    const row = [];
    for (let i = 0; i < 40; i++) row.push(px(0.005 + i * 0.0025, 0.05));
    const spread = r => Math.max(...r.map(c => c[0])) - Math.min(...r.map(c => c[0]));
    out.sharpSpread = spread(row);
    ctl.setParam("halo", "bgBlur", 40); await frame(400);
    const row2 = [];
    for (let i = 0; i < 40; i++) row2.push(px(0.005 + i * 0.0025, 0.05));
    out.blurSpread = spread(row2);
    ctl.setParam("halo", "bgBlur", 0);
    ctl.setParam("halo", "bgDim", 0.8); await frame();
    out.cornerDim = px(0.02, 0.05);
    ctl.setParam("halo", "bgDim", 0);

    // -- bass zoom pulse, deterministic: drawBackdrop on its own canvas ------
    const bd = await import("/web/core/backdrop.js");
    const c = document.createElement("canvas"); c.width = 400; c.height = 225;
    const gfx = { ctx: c.getContext("2d"), store: {}, now: 0, dpr: 1,
      params: { bgEnabled: true, bgImage: IMG, bgPulse: 0.25, bgBassGain: 2, bgDim: 0, bgVignette: 0, bgFit: "cover" } };
    const rect = { x: 0, y: 0, w: 400, h: 225 };
    const quiet = { freq: new Uint8Array(1024), sampleRate: 48000, playing: true };
    const loud = { freq: new Uint8Array(1024).map((_, i) => (i < 8 ? 250 : 0)), sampleRate: 48000, playing: true };
    const run = (sig, frames) => { for (let i = 0; i < frames; i++) { gfx.now += 16; bd.drawBackdrop(gfx, rect, sig); } };
    const edge = () => { // first red→blue edge right of centre
      const d = gfx.ctx.getImageData(200, 112, 200, 1).data;
      for (let x = 0; x < 199; x++) if ((d[x * 4] > 128) !== (d[x * 4 + 4] > 128)) return x;
      return -1;
    };
    run(quiet, 120); const e0 = edge();
    run(loud, 20);   const e1 = edge();
    run(quiet, 200); const e2 = edge();
    out.pulse = { quiet: e0, loud: e1, after: e2 };
    gfx.params.bgPulse = 0; gfx.store = {};
    run(quiet, 60); const f0 = edge(); run(loud, 20);
    out.pulseOff = { quiet: f0, loud: edge() };

    // -- shake vibrate: same bass, faster and jumpier offsets -------------------
    const shakeRun = (buzz) => {
      gfx.params = { ...gfx.params, bgPulse: 0, bgShake: 20, bgShakeBuzz: buzz }; gfx.store = {};
      const xs = [];
      for (let i = 0; i < 240; i++) {
        gfx.now += 16; bd.drawBackdrop(gfx, rect, (i % 30) < 8 ? loud : quiet);
        if (i > 60) xs.push(gfx.store.bdShakeX);
      }
      let d = 0, a = 0;
      for (let i = 1; i < xs.length; i++) { d += Math.abs(xs[i] - xs[i - 1]); a += Math.abs(xs[i]); }
      return { step: +(d / (xs.length - 1)).toFixed(3), size: +(a / xs.length).toFixed(3) };
    };
    out.shake0 = shakeRun(0); out.shake1 = shakeRun(1);
    gfx.params.bgShake = 0;

    // -- bad and missing names -----------------------------------------------
    ctl.setParam("halo", "bgImage", "../../etc/passwd.png"); await sleep(500); await frame();
    out.badState = ctl.bgImageState("../../etc/passwd.png");
    out.badNoteShown = !sec().querySelector(".nova-bg__imagerow .nova-seq__dim").hidden;
    out.badFallsBack = px(0.02, 0.05);
    ctl.setParam("halo", "bgImage", "gone-away.png"); await sleep(500); await frame();
    out.missingOption = [...sec().querySelector("select.nova-bg__pick").options].some(o => o.textContent.includes("(missing)"));
    ctl.setParam("halo", "bgImage", IMG); await frame();

    // -- off restores Halo's own background ----------------------------------
    ctl.setParam("halo", "bgEnabled", false); await frame();
    out.cornerOffAgain = px(0.02, 0.05);
    ctl.setParam("halo", "bgEnabled", true);

    // -- sequences carry it ---------------------------------------------------
    const { checkSetting } = await import("/web/core/sequences.js");
    const { paramSchema } = await import("/web/renderers/registry.js");
    const sch = paramSchema("halo");
    out.seq = { img: checkSetting(sch, "bgImage", IMG), blur: checkSetting(sch, "bgBlur", 12),
                badBlur: checkSetting(sch, "bgBlur", 999), badImg: checkSetting(sch, "bgImage", 5) };
  } catch (e) { out.err = String(e.stack || e); }
  return out;
}, IMG);

fs.rmSync(imgPath, { force: true });
await b.close();

if (R.err) console.log(R.err);
const near = (a, b2, t = 12) => a && b2 && a.every((v, i) => Math.abs(v - b2[i]) <= t);
ck("Waveform has no Background section", R.waveformHasSection === false);
ck("Halo has a Background section", R.haloHasSection === true);
ck("background rows are not repeated under Halo · settings", R.settingsHasNoBgRows);
ck("off by default, no image chosen", R.defaultOff);
ck("the test image is listed after ↻", R.listed);
ck("the folder is shown", R.folderHint.includes("Folder:"), R.folderHint);
ck("effects are dimmed while off", R.effectsDimmed);
ck("choosing an image switches the background on", R.enabledByPick);
ck("the image loads", R.state === "ready", R.state);
ck("the picture shows behind Halo", R.cornerOn[0] > 150 || R.cornerOn[2] > 150, `${R.cornerOn} (was ${R.cornerOff})`);
ck("effects un-dim when on", R.effectsLit);
ck("blur softens the stripes", R.blurSpread < R.sharpSpread * 0.6, `spread ${R.sharpSpread} → ${R.blurSpread}`);
ck("darken darkens", Math.max(...R.cornerDim) < Math.max(...R.cornerOn) * 0.5, `${R.cornerOn} → ${R.cornerDim}`);
ck("bass zooms the picture in", R.pulse.loud > R.pulse.quiet, JSON.stringify(R.pulse));
ck("…and it settles back when the bass stops", Math.abs(R.pulse.after - R.pulse.quiet) <= 2, JSON.stringify(R.pulse));
ck("no zoom with pulse at 0", R.pulseOff.loud === R.pulseOff.quiet, JSON.stringify(R.pulseOff));
ck("bass shake moves the picture", R.shake0.size > 0.3, JSON.stringify(R.shake0));
ck("Shake vibrate makes it buzz: much bigger frame-to-frame jumps", R.shake1.step > R.shake0.step * 3, `${JSON.stringify(R.shake0)} → ${JSON.stringify(R.shake1)}`);
ck("a name that leaves the folder fails to load", R.badState === "error", R.badState);
ck("…says so in the drawer", R.badNoteShown);
ck("…and Halo still draws its own background", near(R.badFallsBack, R.cornerOff), `${R.badFallsBack} vs ${R.cornerOff}`);
ck("a missing saved image is shown as (missing)", R.missingOption);
ck("switching off restores Halo's background", near(R.cornerOffAgain, R.cornerOff), `${R.cornerOffAgain} vs ${R.cornerOff}`);
ck("sequences accept background settings", R.seq.img === IMG && R.seq.blur === 12);
ck("…and reject bad ones", R.seq.badBlur === undefined && R.seq.badImg === undefined);
ck("no page errors", errs.length === 0, errs.join(" | "));

console.log(`\n${PASS} passed, ${FAIL} failed`);
process.exit(FAIL ? 1 : 0);
