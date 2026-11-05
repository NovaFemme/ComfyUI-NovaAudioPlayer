/**
 * bgseqtest.mjs — image-sequence backgrounds: a folder of numbered frames
 * played behind Halo, locked to the song's clock.
 *
 * Folder listing → choosing a folder in the drawer switches source and turns
 * the background on → the right frame for a given song time, at a given
 * frames/s → loop wraps, loop off holds the last frame → the frame cache stays
 * bounded on a long folder → the host draws the frame for the song position
 * after a seek while paused → hostile folder names → sequences validate the
 * new settings.
 *
 *   python3 dev/devserver.py --port 8731 &
 *   node dev/tests/bgseqtest.mjs
 *
 * Test frames are written into the devserver's sequences folder and removed
 * afterwards. Each frame is one flat colour whose red channel encodes its
 * index (index × 8), so a pixel read says which frame is on screen.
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

const TAG = Date.now().toString(36);
const SHORT = `bgseq-${TAG}`, LONG = `bgseq-long-${TAG}`;
const made = await p.evaluate(async () => {
  const frame = (i, w, h) => {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d"); x.fillStyle = `rgb(${(i * 8) % 256},90,160)`; x.fillRect(0, 0, w, h);
    return c.toDataURL("image/png").split(",")[1];
  };
  const short = []; for (let i = 0; i < 30; i++) short.push(frame(i, 64, 36));
  const tiny = frame(0, 8, 5);
  const list = await fetch("/nova_player/backgrounds").then(r => r.json());
  return { folder: list.seqFolder, short, tiny };
});
const dirShort = path.join(made.folder, SHORT), dirLong = path.join(made.folder, LONG);
fs.mkdirSync(dirShort, { recursive: true }); fs.mkdirSync(dirLong, { recursive: true });
made.short.forEach((png, i) => fs.writeFileSync(path.join(dirShort, String(i + 1).padStart(5, "0") + ".png"), Buffer.from(png, "base64")));
fs.writeFileSync(path.join(dirShort, "readme.txt"), "not a frame");
for (let i = 1; i <= 160; i++) fs.writeFileSync(path.join(dirLong, String(i).padStart(5, "0") + ".png"), Buffer.from(made.tiny, "base64"));

const R = await p.evaluate(async ({ SHORT, LONG }) => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const h = window.__host, ctl = h.panel.controller;
  const sec = () => h.element.querySelector('details[data-section="background"]');
  const out = {};
  try {
    if (!h.state.panelOpen) h._togglePanel();
    h.state.viewMode = "halo"; h.panel.refresh(); await sleep(400);
    sec().open = true;
    for (const [k, v] of Object.entries({ bgPulse: 0, bgDim: 0, bgVignette: 0, bgDrift: 0, bgShake: 0, bgFlash: 0, bgBlur: 0 }))
      ctl.setParam("halo", k, v);

    // -- the list ------------------------------------------------------------
    const list = await fetch("/nova_player/backgrounds").then(r => r.json());
    const f = (list.folders || []).find(x => x.name === SHORT);
    out.listed = f ? { frames: f.frames, first: f.first, last: f.last } : null;
    out.notAnImage = !(list.items || []).some(i => i.name === SHORT);

    // -- defaults and the drawer ---------------------------------------------
    out.defaults = { src: h.paramsFor("halo").bgSource, fps: h.paramsFor("halo").bgFps, loop: h.paramsFor("halo").bgLoop };
    sec().querySelector("button[aria-label='Refresh image list']").click(); await sleep(500);
    const seqRow = () => sec().querySelector(".nova-bg__seq");
    const imgRow = () => sec().querySelector(".nova-bg__img");
    out.seqHiddenAtFirst = seqRow().hidden === true && imgRow().hidden === false;
    // Choosing "Image sequence" shows the folder picker.
    const srcSel = [...sec().querySelectorAll("select")].find(s => [...s.options].some(o => o.value === "sequence"));
    srcSel.value = "sequence"; srcSel.dispatchEvent(new Event("change")); await sleep(150);
    out.seqShown = seqRow().hidden === false && imgRow().hidden === true;
    const pick = sec().querySelector(".nova-bg__folder select");
    out.folderOption = [...pick.options].find(o => o.value === SHORT)?.textContent || "";
    ctl.setParam("halo", "bgSource", "image"); await sleep(100);
    pick.value = SHORT; pick.dispatchEvent(new Event("change")); await sleep(600);
    out.afterPick = { on: h.paramsFor("halo").bgEnabled, src: h.paramsFor("halo").bgSource, folder: h.paramsFor("halo").bgFolder };
    ctl.setParam("halo", "bgFps", 10); await sleep(100);
    out.info = sec().querySelector(".nova-bg__seqinfo")?.textContent || "";

    // -- frame for song time, on its own canvas -------------------------------
    const bd = await import("/web/core/backdrop.js");
    out.idx = [bd.frameIndex(0, 24, 30, true), bd.frameIndex(1.25, 10, 30, true), bd.frameIndex(3.5, 10, 30, true),
               bd.frameIndex(3.5, 10, 30, false), bd.frameIndex(-2, 10, 30, true), bd.frameIndex(5, 10, 0, true)];
    const c = document.createElement("canvas"); c.width = 160; c.height = 90;
    const gfx = { ctx: c.getContext("2d"), store: {}, now: 0, dpr: 1,
      params: { bgEnabled: true, bgSource: "sequence", bgFolder: SHORT, bgFps: 10, bgLoop: true,
                bgDim: 0, bgVignette: 0, bgPulse: 0, bgFit: "stretch" } };
    const rect = { x: 0, y: 0, w: 160, h: 90 };
    const at = async (t) => {
      const sig = { currentTime: t, playing: true, freq: new Uint8Array(1024), sampleRate: 48000 };
      for (let i = 0; i < 60; i++) {           // until the exact frame is decoded
        gfx.now += 16; bd.drawBackdrop(gfx, rect, sig);
        const want = gfx.store.bdSeqIndex;
        const r = gfx.ctx.getImageData(80, 45, 1, 1).data[0];
        if (Math.abs(r - (want * 8) % 256) <= 2) return { idx: want, red: r };
        await sleep(30);
      }
      return { idx: gfx.store.bdSeqIndex, red: gfx.ctx.getImageData(80, 45, 1, 1).data[0], timedOut: true };
    };
    out.t0 = await at(0);
    out.t125 = await at(1.25);
    out.t35loop = await at(3.5);
    gfx.params.bgLoop = false;
    out.t35hold = await at(3.5);
    out.t99hold = await at(99);
    gfx.params.bgLoop = true; gfx.params.bgFps = 24;
    out.fps24 = await at(0.5);                 // frame 12

    // -- a long folder streams; the cache stays bounded -----------------------
    gfx.params.bgFolder = LONG; gfx.params.bgFps = 60;
    for (let t = 0; t < 2.7; t += 0.05) {
      gfx.now += 16; bd.drawBackdrop(gfx, rect, { currentTime: t, playing: true, freq: new Uint8Array(1024), sampleRate: 48000 });
      await sleep(5);
    }
    await sleep(300);
    out.cacheSize = bd._frameCacheSize();
    out.cacheCap = bd.FRAME_CACHE;
    out.longState = bd.folderState(LONG);

    // -- the host: seek while paused, the frame follows -----------------------
    ctl.setParam("halo", "bgFps", 10); ctl.setParam("halo", "bgLoop", true);
    // The harness has no real file (its engine feeds a demo clock), so pin the
    // song clock the way a paused, seeked <audio> would report it.
    const e = h.engine, orig = e.update.bind(e);
    e.update = (...a) => { const sg = orig(...a); sg.currentTime = 1.5; sg.playing = false; return sg; };
    h.markDirty(); await sleep(900); h.markDirty(); await sleep(300);
    const L = h._layout(), k = h.canvas.width / h._cssW;
    const red = h.canvas.getContext("2d").getImageData(Math.round((L.wfX + 8) * k), Math.round((L.wfTop + 8) * k), 1, 1).data[0];
    out.host = { time: 1.5, idx: ctl.bgFrameIndex(), red };

    // -- hostile and missing folders ------------------------------------------
    const code = async u => (await fetch(u)).status;
    out.codes = {
      escape: await code("/nova_player/backgrounds/seq/..%2F..%2Fetc"),
      escFrame: await code(`/nova_player/backgrounds/seq/${SHORT}/..%2F..%2Fx.png`),
      txt: await code(`/nova_player/backgrounds/seq/${SHORT}/readme.txt`),
      missing: await code("/nova_player/backgrounds/seq/does-not-exist"),
      frame: await code(`/nova_player/backgrounds/seq/${SHORT}/00003.png`),
    };
    ctl.setParam("halo", "bgFolder", "does-not-exist"); h.markDirty(); await sleep(700);
    out.missingNote = !sec().querySelector(".nova-bg__folder .nova-seq__dim").hidden;
    out.missingOption = [...pick.options].some(o => o.textContent.includes("(missing)"));

    // -- back to a single image ----------------------------------------------
    ctl.setParam("halo", "bgSource", "image"); await sleep(150);
    out.imageAgain = seqRow().hidden === true && imgRow().hidden === false;

    // -- sequences ------------------------------------------------------------
    const { checkSetting } = await import("/web/core/sequences.js");
    const { paramSchema } = await import("/web/renderers/registry.js");
    const sch = paramSchema("halo");
    out.seq = { folder: checkSetting(sch, "bgFolder", SHORT), src: checkSetting(sch, "bgSource", "sequence"),
                fps: checkSetting(sch, "bgFps", 30), badFps: checkSetting(sch, "bgFps", 999),
                badSrc: checkSetting(sch, "bgSource", "video"), loop: checkSetting(sch, "bgLoop", false) };
  } catch (e) { out.err = String(e.stack || e); }
  return out;
}, { SHORT, LONG });

fs.rmSync(dirShort, { recursive: true, force: true });
fs.rmSync(dirLong, { recursive: true, force: true });
await b.close();

if (R.err) console.log(R.err);
const J = JSON.stringify;
ck("a numbered folder is listed as a sequence", R.listed?.frames === 30 && R.listed.first === "00001.png" && R.listed.last === "00030.png", J(R.listed));
ck("…and not as an image", R.notAnImage);
ck("defaults: single image, 24 frames/s, loop on", R.defaults.src === "image" && R.defaults.fps === 24 && R.defaults.loop === true, J(R.defaults));
ck("the sequence rows are hidden for a single image", R.seqHiddenAtFirst);
ck("choosing Image sequence shows the folder picker", R.seqShown);
ck("the folder is offered with its frame count", R.folderOption.includes("30 frames"), R.folderOption);
ck("picking a folder switches source and turns it on", R.afterPick.on === true && R.afterPick.src === "sequence" && R.afterPick.folder === SHORT, J(R.afterPick));
ck("the drawer says how long the frames last", /30 frames · 3\.0 s at 10 frames\/s · then loops/.test(R.info), R.info);
ck("frameIndex: time × fps, loop wraps, hold clamps", J(R.idx) === J([0, 12, 5, 29, 0, -1]), J(R.idx));
ck("t=0 shows frame 0", R.t0.idx === 0 && !R.t0.timedOut, J(R.t0));
ck("t=1.25 s at 10 fps shows frame 12", R.t125.idx === 12 && !R.t125.timedOut, J(R.t125));
ck("past the end with loop on, it wraps (3.5 s → frame 5)", R.t35loop.idx === 5 && !R.t35loop.timedOut, J(R.t35loop));
ck("loop off holds the last frame", R.t35hold.idx === 29 && R.t99hold.idx === 29 && !R.t99hold.timedOut, J(R.t99hold));
ck("24 fps: 0.5 s → frame 12", R.fps24.idx === 12 && !R.fps24.timedOut, J(R.fps24));
ck("a 160-frame folder streams without loading everything", R.cacheSize <= R.cacheCap && R.longState.frames === 160, `${R.cacheSize} cached, cap ${R.cacheCap}`);
ck("after a seek while paused, the host shows the frame for the song time",
   R.host.idx === Math.floor(R.host.time * 10) % 30 && Math.abs(R.host.red - (R.host.idx * 8) % 256) <= 3, J(R.host));
ck("frame route serves a frame", R.codes.frame === 200);
ck("…refuses escapes and non-frames", R.codes.escape === 400 && R.codes.escFrame === 400 && R.codes.txt === 400, J(R.codes));
ck("…404 for a missing folder", R.codes.missing === 404);
ck("a missing folder says so in the drawer", R.missingNote);
ck("…and is shown as (missing)", R.missingOption);
ck("switching back to Single image swaps the rows", R.imageAgain);
ck("sequences accept the new settings", R.seq.folder === SHORT && R.seq.src === "sequence" && R.seq.fps === 30 && R.seq.loop === false, J(R.seq));
ck("…and reject bad ones", R.seq.badFps === undefined && R.seq.badSrc === undefined);
ck("no page errors", errs.length === 0, errs.join(" | "));

console.log(`\n${PASS} passed, ${FAIL} failed`);
process.exit(FAIL ? 1 : 0);
