/**
 * bgfoldertest.mjs — where background pictures and image sequences come from,
 * as the drawer shows it.
 *
 * Pictures: the backgrounds folder itself and its sub-folders (grouped in the
 * dropdown). Sequences: sub-folders of the sequences folder only. The folder
 * hint under the picker names the folder for the chosen source, and switches
 * with it. The samples shipped with the pack (backgrounds/sample,
 * sequences/sample) are offered on a fresh install and play.
 *
 *   python3 dev/devserver.py --port 8731 &
 *   node dev/tests/bgfoldertest.mjs
 *
 * A test picture is written into a sub-folder of the devserver's backgrounds
 * folder and removed afterwards.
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

const GROUP = `set-${Date.now().toString(36)}`;
const made = await p.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = 64; c.height = 36;
  c.getContext("2d").fillStyle = "#33cc66"; c.getContext("2d").fillRect(0, 0, 64, 36);
  const list = await fetch("/nova_player/backgrounds").then(r => r.json());
  return { folder: list.folder, seqFolder: list.seqFolder, png: c.toDataURL("image/png").split(",")[1] };
});
const groupDir = path.join(made.folder, GROUP);
fs.mkdirSync(groupDir, { recursive: true });
fs.writeFileSync(path.join(groupDir, "green.png"), Buffer.from(made.png, "base64"));

const R = await p.evaluate(async ({ GROUP }) => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const h = window.__host, ctl = h.panel.controller;
  const sec = () => h.element.querySelector('details[data-section="background"]');
  const out = {};
  try {
    if (!h.state.panelOpen) h._togglePanel();
    h.state.viewMode = "ribbon"; h.panel.refresh(); await sleep(400);
    sec().open = true;
    sec().querySelector("button[aria-label='Refresh image list']").click(); await sleep(500);
    const hint = () => sec().querySelector(".nova-seq__folder")?.textContent || "";
    const list = await fetch("/nova_player/backgrounds").then(r => r.json());
    out.roots = { folder: list.folder, seqFolder: list.seqFolder };

    // -- the hint follows the source -------------------------------------------
    ctl.setParam("ribbon", "bgSource", "image"); await sleep(150);
    out.hintImage = hint();
    ctl.setParam("ribbon", "bgSource", "sequence"); await sleep(150);
    out.hintSeq = hint();
    ctl.setParam("ribbon", "bgSource", "image"); await sleep(150);
    out.hintBack = hint();

    // -- pictures: top level and sub-folders, grouped --------------------------
    const imgSel = sec().querySelector(".nova-bg__img select");
    const groups = [...imgSel.querySelectorAll("optgroup")].map(g => ({ label: g.label, opts: [...g.querySelectorAll("option")].map(o => [o.value, o.textContent]) }));
    out.groups = groups;
    out.listGroup = list.items.find(i => i.name === `${GROUP}/green.png`)?.group;

    // -- sequences: sub-folders of the sequences folder, the sample included ----
    const seqSel = sec().querySelector(".nova-bg__folder select");
    out.seqOptions = [...seqSel.options].map(o => [o.value, o.textContent]);
    out.groupNotSeq = !list.folders.some(f => f.name === GROUP);

    // -- the grouped picture loads and draws -----------------------------------
    imgSel.value = `${GROUP}/green.png`; imgSel.dispatchEvent(new Event("change")); await sleep(800);
    out.picked = { on: h.paramsFor("ribbon").bgEnabled, src: h.paramsFor("ribbon").bgSource, img: h.paramsFor("ribbon").bgImage };
    out.imgState = ctl.bgImageState(`${GROUP}/green.png`);
    out.sampleImg = await fetch("/nova_player/backgrounds/file/sample/default_sample.png").then(r => [r.status, r.headers.get("content-type")]);

    // -- the sample sequence plays ---------------------------------------------
    seqSel.value = "sample"; seqSel.dispatchEvent(new Event("change")); await sleep(1200);
    out.seqPicked = { src: h.paramsFor("ribbon").bgSource, folder: h.paramsFor("ribbon").bgFolder };
    out.seqState = ctl.bgFolderState("sample");
    out.info = sec().querySelector(".nova-bg__seqinfo")?.textContent || "";
    const bd = await import("/web/core/backdrop.js");
    const c = document.createElement("canvas"); c.width = 160; c.height = 90;
    const gfx = { ctx: c.getContext("2d"), store: {}, now: 0, dpr: 1,
      params: { bgEnabled: true, bgSource: "sequence", bgFolder: "sample", bgFps: 4, bgLoop: true, bgDim: 0, bgVignette: 0, bgPulse: 0, bgFit: "stretch" } };
    for (let i = 0; i < 120 && gfx.store.bdSeqShown !== 5; i++) {
      gfx.now += 16; bd.drawBackdrop(gfx, { x: 0, y: 0, w: 160, h: 90 }, { currentTime: 1.3, playing: true, freq: new Uint8Array(1024), sampleRate: 48000 });
      await sleep(25);
    }
    out.seqShown = gfx.store.bdSeqShown;
    const d = gfx.ctx.getImageData(80, 45, 1, 1).data;
    out.seqPixel = [d[0], d[1], d[2]];
  } catch (e) { out.error = String(e.stack || e); }
  return out;
}, { GROUP });

fs.rmSync(groupDir, { recursive: true, force: true });
await b.close();

if (R.error) console.log(R.error);
const J = JSON.stringify;
ck("the listing names both folders", !!R.roots?.folder && !!R.roots?.seqFolder && R.roots.folder !== R.roots.seqFolder, J(R.roots));
ck("hint: Image names the backgrounds folder", R.hintImage === `Folder: ${R.roots.folder}`, R.hintImage);
ck("hint: Sequence names the sequences folder", R.hintSeq === `Folder: ${R.roots.seqFolder}`, R.hintSeq);
ck("hint: switches back with the source", R.hintBack === R.hintImage);
const g = R.groups?.find(x => x.label === GROUP);
ck("a sub-folder of backgrounds is a group in the picture list", !!g && g.opts.some(([v, t]) => v === `${GROUP}/green.png` && t === "green.png"), J(R.groups));
ck("…listed with its group", R.listGroup === GROUP);
const s = R.groups?.find(x => /included sample/.test(x.label));
ck("the included sample picture is offered, marked", !!s && s.opts.some(([v]) => v === "sample/default_sample.png"), J(R.groups));
ck("a sub-folder of backgrounds is not a sequence", R.groupNotSeq);
ck("the included sample sequence is offered (12 frames)", R.seqOptions?.some(([v, t]) => v === "sample" && /12 frames/.test(t) && /included sample/.test(t)), J(R.seqOptions));
ck("picking a grouped picture turns it on", R.picked?.on === true && R.picked.src === "image" && R.picked.img === `${GROUP}/green.png`, J(R.picked));
ck("…and it loads", R.imgState === "ready", R.imgState);
ck("the sample picture is served", R.sampleImg?.[0] === 200 && R.sampleImg[1] === "image/png", J(R.sampleImg));
ck("picking the sample sequence switches the source", R.seqPicked?.src === "sequence" && R.seqPicked.folder === "sample", J(R.seqPicked));
ck("…its frames are found", R.seqState?.state === "ready" && R.seqState.frames === 12, J(R.seqState));
ck("…the drawer says how long it lasts", /^12 frames/.test(R.info), R.info);
ck("…and it plays (frame 6 at 1.3 s × 4 fps)", R.seqShown === 5 && R.seqPixel.some(v => v > 10), `${R.seqShown} ${J(R.seqPixel)}`);
ck("no page errors", errs.length === 0, errs.join(" | "));
console.log(`\n${PASS} passed, ${FAIL} failed`);
process.exit(FAIL ? 1 : 0);
