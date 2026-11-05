/**
 * backdrop.js — a background image behind a decorative renderer, with effects
 * that react to the music on their own.
 *
 * A standard feature, OFF by default. Any renderer module that sets
 * `backdrop: true` gets a "Background" section in the settings drawer and this
 * layer drawn behind it; the renderer writes no code for it beyond not painting
 * an opaque background of its own when `gfx.backdrop` is true (see
 * _template_decorative.js). Halo is the first.
 *
 * The settings are ordinary renderer params (BACKDROP_PARAMS, merged into the
 * renderer's schema by registry.js), so they are saved per node, can be written
 * to a theme, show in the drawer, and are recorded by sequences — like any
 * other setting.
 *
 * The effects read the audio themselves (low band of the spectrum), so they
 * are independent of whatever the renderer in front is doing.
 *
 * IMAGE SEQUENCES. Instead of one picture, the background can be a folder of
 * numbered frames (backgrounds/<folder>/00001.png ...) played as an animation
 * locked to the SONG's clock: frame = song time × frames per second. Pause the
 * song and the picture holds; seek and it jumps. When the frames run out it
 * loops, or holds the last frame. Matching the number of frames to the song is
 * the user's job: 1000 frames at 24 fps last 41.7 s.
 *
 * Frames are streamed, never all loaded: a window just ahead of the playhead is
 * fetched and decoded while older frames are dropped (FRAME_CACHE). If a frame
 * is not ready in time the newest ready frame before it stays on screen, so a
 * slow disk drops frames rather than flickering.
 *
 * COST. Blur and saturation are baked once into an offscreen copy sized to the
 * view, rebuilt only when the image, the view size or those two settings
 * change. Each frame then draws that copy once with a transform (zoom, shake,
 * drift), plus a hue filter only when colour cycling is on, and up to three
 * flat overlays. Zoom only ever scales UP from a cover-fitted image, and is
 * raised just enough to hide any edge a shake or drift would reveal.
 */

import { byteToNorm, smoothingAlpha } from "./gfx.js";

const fract = x => x - Math.floor(x);

const S = "background";

/** Merged into the params of every renderer with `backdrop: true`. */
export const BACKDROP_PARAMS = {
    bgEnabled:  { group: "Picture", type: "toggle", default: false, label: "Show background", section: S },
    bgSource:   { group: "Picture", type: "select", default: "image", label: "Source", section: S,
                  options: [{ value: "image", label: "Image" },
                            { value: "sequence", label: "Sequence" }] },
    bgImage:    { group: "Picture", type: "image",  default: "",    label: "Image", section: S },
    bgFolder:   { group: "Picture", type: "folder", default: "",    label: "Sequence folder", section: S },
    bgFps:      { group: "Sequence", type: "range", min: 0.1, max: 60, step: 0.1, default: 24, label: "Playback fps", section: S },
    bgLoop:     { group: "Sequence", type: "toggle", default: true, label: "Loop the sequence", section: S },
    bgPingPong: { group: "Sequence", type: "toggle", default: false, label: "Ping-pong (forward, then back)", section: S },
    bgBlend:    { group: "Sequence", type: "toggle", default: false, label: "Blend between frames", section: S },
    bgBeatStep: { group: "Sequence", type: "toggle", default: false, label: "Move on the beat", section: S },
    bgBeatRest: { group: "Sequence", type: "range", min: 0, max: 100, step: 5, default: 35, label: "Speed between beats (%)", section: S },
    bgFpsReact: { group: "Sequence", type: "range", min: 0, max: 60, step: 1, default: 0, label: "Speed follows music (±%)", section: S },
    bgFit:      { group: "Look", type: "select", default: "cover", label: "Fit", section: S,
                  options: [{ value: "cover", label: "Fill (crop)" },
                            { value: "contain", label: "Whole image" },
                            { value: "stretch", label: "Stretch" }] },
    bgDim:      { group: "Look", type: "range", min: 0, max: 0.95, step: 0.01, default: 0.35, label: "Darken", section: S },
    bgBlur:     { group: "Look", type: "range", min: 0, max: 40, step: 1, default: 0, label: "Blur (px)", section: S },
    bgSaturate: { group: "Look", type: "range", min: 0, max: 2, step: 0.05, default: 1, label: "Saturation", section: S },
    bgVignette: { group: "Look", type: "range", min: 0, max: 1, step: 0.05, default: 0.35, label: "Vignette", section: S },
    bgPulse:    { group: "Music", type: "range", min: 0, max: 0.25, step: 0.005, default: 0.05, label: "Bass zoom pulse", section: S },
    bgBassGain: { group: "Music", type: "range", min: 0.5, max: 4, step: 0.1, default: 1.5, label: "Bass sensitivity", section: S },
    bgFlash:    { group: "Music", type: "range", min: 0, max: 1, step: 0.05, default: 0, label: "Beat flash", section: S },
    bgShake:    { group: "Music", type: "range", min: 0, max: 24, step: 1, default: 0, label: "Bass shake (px)", section: S },
    bgShakeBuzz:{ group: "Music", type: "range", min: 0, max: 1, step: 0.05, default: 0, label: "Shake vibrate", section: S },
    bgDrift:    { group: "Motion", type: "range", min: 0, max: 1, step: 0.05, default: 0, label: "Slow drift", section: S },
    bgSpin:     { group: "Motion", type: "range", min: -10, max: 10, step: 0.5, default: 0, label: "Slow rotate (°/s)", section: S },
    bgHue:      { group: "Motion", type: "range", min: 0, max: 90, step: 1, default: 0, label: "Colour cycle (°/s)", section: S },
    bgKenBurns: { group: "Motion", type: "toggle", default: false, label: "Ken Burns (slow zoom and pan)", section: S },
    bgKenZoom:  { group: "Motion", type: "range", min: 0.02, max: 0.3, step: 0.01, default: 0.12, label: "Ken Burns amount", section: S },
};

// ---------------------------------------------------------------------------
// Image loading — one cache per page, shared by every player
// ---------------------------------------------------------------------------

const IMAGES = new Map();          // name -> { img, state: "loading" | "ready" | "error" }

/** A picture's URL. Grouped pictures are "folder/file.png": each part is encoded on its own. */
export function imageUrl(name) {
    return `/nova_player/backgrounds/file/${String(name).split("/").map(encodeURIComponent).join("/")}`;
}

/** The decoded image, or null while loading / on error. `onReady(state)` fires once it loads or fails. */
export function getImage(name, onReady) {
    if (!name) return null;
    let e = IMAGES.get(name);
    if (!e) {
        const img = new Image();
        e = { img, state: "loading", waiters: new Set() };
        IMAGES.set(name, e);
        const done = state => () => {
            e.state = state;
            const fs = [...e.waiters]; e.waiters.clear();
            for (const f of fs) { try { f(state); } catch { /* a closed node */ } }
        };
        img.onload = done("ready");
        img.onerror = done("error");
        img.src = imageUrl(name);
    }
    if (e.state === "ready") return e.img;
    if (e.state === "loading" && onReady) e.waiters.add(onReady);
    return null;
}

export function imageState(name) {
    const e = name && IMAGES.get(name);
    return e ? e.state : "none";
}

/** Forget cached images, so a file replaced on disk is fetched again. */
export function forgetImages() { IMAGES.clear(); }

// ---------------------------------------------------------------------------
// Image sequences — frame lists per folder, and a streaming frame cache
// ---------------------------------------------------------------------------

const FOLDERS = new Map();         // folder -> { state, frames: [names], message? }
const FRAMES = new Map();          // "url|width" -> { state, bmp, bytes, used, ctrl }  (insertion = LRU order)
/** Most frames kept at once, across every player on the page (also capped by BUDGET bytes). */
export const FRAME_CACHE = 96;
let bust = Date.now().toString(36); // changes on ↻, so replaced frames are refetched

export function frameUrl(folder, name) {
    return `/nova_player/backgrounds/seq/${encodeURIComponent(folder)}/${encodeURIComponent(name)}?v=${bust}`;
}

/** The folder's frame names, or null while loading / on error. */
export function getFrameList(folder, onReady) {
    if (!folder) return null;
    let e = FOLDERS.get(folder);
    if (!e) {
        e = { state: "loading", frames: [], waiters: new Set() };
        FOLDERS.set(folder, e);
        fetch(`/nova_player/backgrounds/seq/${encodeURIComponent(folder)}`, { cache: "no-store" })
            .then(r => r.json().then(d => ({ r, d })))
            .then(({ r, d }) => {
                if (!r.ok || d.status !== "success") throw new Error(d.message || `HTTP ${r.status}`);
                e.frames = Array.isArray(d.frames) ? d.frames : [];
                e.state = e.frames.length ? "ready" : "error";
                if (!e.frames.length) e.message = "No numbered frames in this folder";
            })
            .catch(err => { e.state = "error"; e.message = String(err && err.message || err); })
            .finally(() => {
                const fs = [...e.waiters]; e.waiters.clear();
                for (const f of fs) { try { f(e.state); } catch { /* a closed node */ } }
            });
    }
    if (e.state === "ready") return e.frames;
    if (e.state === "loading" && onReady) e.waiters.add(onReady);
    return null;
}

/** "none" | "loading" | "ready" | "error", plus the frame count when ready. */
export function folderState(folder) {
    const e = folder && FOLDERS.get(folder);
    return e ? { state: e.state, frames: e.frames.length, message: e.message || "" } : { state: "none", frames: 0 };
}

// Frames are fetched and decoded with createImageBitmap, already scaled to
// about the size they are shown at: a 1920×1080 PNG costs 8 MB decoded, and a
// cache of full-size Image elements let the browser drop and lazily re-decode
// them on the main thread mid-draw — on a real machine that stalled playback
// for seconds and showed whatever old frame was still around.
const MAX_INFLIGHT = 6;                 // parallel fetch+decode (a browser allows 6 per host)
const BUDGET = 320 * 1024 * 1024;       // decoded bytes held, all players together
const IDLE_MS = 1500;                   // a frame nobody asked for this long is dropped
let inflight = 0;
let held = 0;
let avgLoadMs = 150;                    // running fetch+decode time, for aiming loads ahead

function freeFrame(key, e) {
    if (e.ctrl) { try { e.ctrl.abort(); } catch { /* done */ } }
    if (e.bmp) { held -= e.bytes || 0; try { e.bmp.close(); } catch { /* closed */ } }
    e.closed = true;
    FRAMES.delete(key);
}

function loadFrame(key, url, w) {
    const t0 = performance.now();
    const e = { state: "loading", bmp: null, bytes: 0, used: t0, ctrl: null, waiter: null };
    FRAMES.set(key, e);
    inflight++;
    e.ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    fetch(url, e.ctrl ? { signal: e.ctrl.signal } : undefined)
        .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.blob(); })
        // Scaled down only when shown much smaller than a typical frame: a
        // resize costs extra decode time and a little sharpness, worth it
        // only for the memory it saves on a small node.
        .then(blob => createImageBitmap(blob, w && w < 1280 ? { resizeWidth: w, resizeQuality: "high" } : undefined))
        .then(bmp => {
            if (e.closed) { bmp.close(); return; }
            e.bmp = bmp; e.state = "ready";
            avgLoadMs += (performance.now() - t0 - avgLoadMs) * 0.2;
            e.bytes = bmp.width * bmp.height * 4; held += e.bytes;
            const f = e.waiter; e.waiter = null;
            if (f) { try { f(); } catch { /* closed node */ } }
        })
        .catch(() => { if (!e.closed) e.state = "error"; })
        .finally(() => { inflight--; e.ctrl = null; });
    return e;
}

/** A frame's bitmap is gone once closed; drawing it would throw or draw nothing. */
const usable = img => !!img && (img.naturalWidth > 0 || (typeof ImageBitmap !== "undefined" && img instanceof ImageBitmap && img.width > 0));

/** Which frame the song is on, or -1 past the end of a sequence that does not loop. */
export function frameIndex(songTime, fps, count, loop) {
    if (!(count > 0)) return -1;
    const i = Math.floor(Math.max(0, songTime || 0) * Math.max(1, fps || 1) + 1e-6);
    if (loop) return i % count;
    return Math.min(i, count - 1);
}

/**
 * The image to show for this moment of the song.
 *
 * - The exact frame when it is decoded. Otherwise the newest decoded frame
 *   before it — but never an older one than is already on screen, and never
 *   a frame from ahead: a late frame is held, the picture never steps back
 *   or skips forward and then back. (The first version fell back to frames up
 *   to 3 s behind or ahead, which on a slow load looked like the video
 *   jumping between scenes.)
 * - Loads run in order of need from the playhead, at most MAX_INFLIGHT at
 *   once; a load the playhead has already passed is cancelled, so a slow
 *   disk drops frames instead of falling further and further behind.
 *
 * @param decodeW  the width to decode frames at (≈ view width × dpr)
 */
function sequenceImage(store, p, sig, onReady, decodeW, songTime) {
    const frames = getFrameList(p.bgFolder, onReady);
    const keepShown = () => (store.bdSeqFolder === p.bgFolder && usable(store.bdSeqImg) ? store.bdSeqImg : null);
    if (!frames) return keepShown();
    const fps = Math.max(0.1, Math.min(60, p.bgFps || 24));
    const loop = p.bgLoop !== false;
    const n = frames.length;
    // "Speed follows music": the frame position is accumulated, so the rate
    // can change smoothly — faster when the bass and the level are up, slower
    // in quiet parts, never more than ±bgFpsReact % from the set rate. The
    // position is advanced by the SONG's progress, so pausing still holds it;
    // a seek puts it back on time × fps.
    const react = Math.max(0, Math.min(60, p.bgFpsReact || 0)) / 100;
    let pos = songTime * fps;
    if (react > 0) {
        const d = store.bdPosT === undefined ? null : songTime - store.bdPosT;
        store.bdPosT = songTime;
        if (d === null || d < -0.25 || d > 1 || store.bdPos === undefined) store.bdPos = pos;
        else if (d > 0) {
            // Relative to the song's own recent average (~8 s), so a loud
            // track does not just run fast all the way through: over a song
            // the rate averages out near the set fps, and the build-ups and
            // drops are what speed it up and slow it down.
            const drive = Math.max(-1, Math.min(1, ((store.bdDrive ?? 0) - (store.bdDriveAvg ?? store.bdDrive ?? 0)) * 3));
            store.bdRate = 1 + react * drive;
            store.bdPos += d * fps * store.bdRate;
        }
        pos = store.bdPos;
    } else {
        store.bdPos = store.bdPosT = undefined;
        store.bdRate = 1;
    }
    // "Move on the beat": the sequence keeps moving and surges forward on
    // every beat, instead of standing still between beats (which looked
    // stuck, above all with a video clip, or when a quiet part had no beat
    // the follower could hear).
    //
    //  * Each beat moves the sequence on by as many frames as Playback fps
    //    would in one beat (the tempo is measured from the beats), and never
    //    less than one frame, so a slow set of stills still changes on every
    //    beat.
    //  * "Speed between beats" is the share of that kept as a steady glide;
    //    the rest arrives as a surge right after the beat, fast at first and
    //    easing out, like a camera push.
    //  * When the beats stop (a break, a quiet intro), the glide speeds up to
    //    the normal rate within a second, so the picture never freezes.
    //
    // The position is driven by the song's clock, so pausing holds it and an
    // offline render moves exactly like playback.
    if (p.bgBeatStep) {
        const d = store.bdBtT === undefined ? null : songTime - store.bdBtT;
        store.bdBtT = songTime;
        const beats = store.bdBeats || 0;
        if (store.bdBtPos === undefined) { store.bdBtPos = 0; store.bdBtDebt = 0; store.bdBtSeen = beats; }
        const iv = Math.max(0.25, Math.min(1.5, store.bdBeatIv ?? 0.5));
        const perBeat = Math.max(1, fps * iv);
        const rest = Math.max(0, Math.min(100, p.bgBeatRest ?? 35)) / 100;
        const fresh = beats - store.bdBtSeen;
        store.bdBtSeen = beats;
        if (fresh > 0) store.bdBtDebt = Math.min(3 * perBeat, store.bdBtDebt + Math.min(fresh, 2) * (1 - rest) * perBeat);
        if (d !== null && d > 0 && d <= 1) {
            const tau = Math.min(0.16, 0.3 * iv);
            const surge = store.bdBtDebt * (1 - Math.exp(-d / tau));
            store.bdBtDebt -= surge;
            const full = perBeat / iv;
            const since = store.bdSince ?? 1;
            const gap = Math.max(0, Math.min(1, (since - 1.6 * iv) / 1));
            const glide = full * (rest + (1 - rest) * gap);
            store.bdBtPos += surge + glide * d;
        }
        pos = store.bdBtPos;
    } else {
        store.bdBtPos = store.bdBtT = undefined;
    }
    if (!(n > 0)) return null;
    // Linear frame number → file index. Loop wraps; ping-pong runs
    // 0 … n-1 … 1 and round again; no loop holds the last frame.
    const pingpong = loop && p.bgPingPong === true && n > 1;
    const idxAt = j => {
        if (pingpong) { const per = 2 * n - 2, m = ((j % per) + per) % per; return m < n ? m : per - m; }
        if (loop) return ((j % n) + n) % n;
        return Math.max(0, Math.min(j, n - 1));
    };
    const ip = Math.floor(pos + 1e-6);
    const frac = Math.max(0, Math.min(1, pos - ip));
    const at = idxAt(ip);
    store.bdSeqIndex = at;
    store.bdSeqPos = pos;

    const now = performance.now();
    const ahead = Math.max(3, Math.min(20, Math.round(fps * 0.75)));
    const keyOf = j => `${frameUrl(p.bgFolder, frames[j])}|${decodeW}`;

    // "Never step back" is judged on the linear frame number (so a loop wrap
    // or a ping-pong turn is not a step back). A seek, another folder or size
    // resets it.
    const shown = store.bdSeqShown;
    if (store.bdSeqFolder !== p.bgFolder || store.bdSeqW !== decodeW || shown === undefined ||
        ip < shown - 1 || ip > shown + ahead * 3) {
        store.bdSeqShown = undefined;
    }

    // Wanted: the frames from where the playhead will be when a load started
    // now finishes (the running load time × fps) onward. A frame that would
    // arrive after its moment is not fetched at all, so a machine that cannot
    // decode every frame shows evenly spaced ones, on time, instead of every
    // frame late. The playhead's own frame stays wanted if already on its way.
    // A song that is not moving (paused, or just seeked and still buffering)
    // needs the playhead's own frame, not frames it will never reach.
    const moving = sig.playing !== false && store.bdSeqT !== undefined && songTime !== store.bdSeqT;
    store.bdSeqT = songTime;
    const lead = moving ? Math.min(ahead, Math.ceil((avgLoadMs * 1.25 / 1000) * fps)) : 0;
    const wanted = new Set();
    const exactKey = keyOf(at);
    if (FRAMES.has(exactKey)) wanted.add(exactKey);
    // Blending needs the frame after the playhead too.
    if (p.bgBlend) { const nk = keyOf(idxAt(ip + 1)); if (FRAMES.has(nk)) wanted.add(nk); }
    for (let k = lead; k <= lead + ahead; k++) {
        if (!loop && k > lead && ip + k > n - 1) break;   // past the end: just the last frame
        const j = idxAt(ip + k);
        const key = keyOf(j);
        wanted.add(key);
        let e = FRAMES.get(key);
        if (e) { e.used = now; FRAMES.delete(key); FRAMES.set(key, e); }       // LRU: most recent last
        else if (inflight < MAX_INFLIGHT) e = loadFrame(key, frameUrl(p.bgFolder, frames[j]), decodeW);
        // Paused after a seek: one redraw when the exact frame arrives.
        if (e && k === 0 && e.state === "loading" && !sig.playing) e.waiter = onReady;
    }

    // Pick: exact, else the newest decoded before it (not older than shown).
    let best = null, bestLin = -1;
    const exact = FRAMES.get(keyOf(at));
    if (exact && exact.state === "ready") { best = exact; bestLin = ip; }
    else {
        const floor = store.bdSeqShown ?? -Infinity;
        for (let k = 1; k <= ahead * 2; k++) {
            const j = ip - k;
            if (j < 0 || j <= floor) break;
            const e = FRAMES.get(keyOf(idxAt(j)));
            if (e && e.state === "ready") { best = e; bestLin = j; break; }
        }
    }
    if (best) {
        best.used = now;
        store.bdSeqImg = best.bmp; store.bdSeqShown = bestLin;
        store.bdSeqFolder = p.bgFolder; store.bdSeqW = decodeW;
    }
    const shownImg = keepShown();
    // The layer under the blend and the Ken Burns state follow the frame
    // actually shown; the next frame is blended in only when the exact frame
    // is up and its successor has arrived.
    store.bdSeqLin = store.bdSeqShown ?? ip;
    store.bdSeqFrac = store.bdSeqLin === ip ? frac : 1;
    store.bdSeqNext = null;
    if (p.bgBlend && store.bdSeqLin === ip && frac > 0.001) {
        const ne = FRAMES.get(keyOf(idxAt(ip + 1)));
        if (ne && ne.state === "ready" && ne.bmp !== shownImg) { ne.used = now; store.bdSeqNext = ne.bmp; }
    }
    const nextImg = store.bdSeqNext;

    // Housekeeping, page-wide: cancel loads nobody wants any more, drop frames
    // idle for a while, and keep the decoded total under budget (oldest first).
    for (const [key, e] of FRAMES) {
        if (e.bmp && (e.bmp === shownImg || e.bmp === nextImg)) { e.used = now; continue; }
        const idle = now - e.used > IDLE_MS;
        if (e.state === "loading" && !wanted.has(key) && now - e.used > 250) freeFrame(key, e);
        else if (e.state !== "loading" && (idle || e.state === "error")) freeFrame(key, e);
    }
    for (const [key, e] of FRAMES) {
        if (held <= BUDGET && FRAMES.size <= FRAME_CACHE) break;
        if (wanted.has(key) || (e.bmp && (e.bmp === shownImg || e.bmp === nextImg))) continue;
        freeFrame(key, e);
    }
    return shownImg;
}

/**
 * True when the background drew exactly what it should for this moment: the
 * exact sequence frame (and, blending, the next one), or a loaded picture. The
 * offline render waits for this before encoding a frame; live drawing never
 * waits. Missing files count as settled, so a render is never stuck.
 */
export function backdropSettled(store, p) {
    if (!p || p.bgEnabled !== true) return true;
    if (p.bgSource !== "sequence") return !p.bgImage || imageState(p.bgImage) !== "loading";
    if (!p.bgFolder) return true;
    const fs = FOLDERS.get(p.bgFolder);
    if (!fs || fs.state === "loading") return false;
    if (fs.state === "error") return true;
    if (!store || store.bdSeqPos === undefined) return false;
    if (store.bdSeqShown !== Math.floor(store.bdSeqPos + 1e-6)) return false;
    if (p.bgBlend && (store.bdSeqFrac ?? 0) > 0.001 && !store.bdSeqNext) return false;
    return true;
}

/** For tests: how many frames are held right now. */
export const _frameCacheSize = () => FRAMES.size;

/** Forget frame lists and frames, so files changed on disk are read again. */
export function forgetSequences() {
    FOLDERS.clear();
    for (const [key, e] of [...FRAMES]) freeFrame(key, e);
    bust = Date.now().toString(36);
}

/**
 * { ok, folder, seqFolder, items: [{ name, group, bytes, sample? }],
 *   folders: [{ name, frames, first, last, sample? }] }
 * folder = the backgrounds folder (pictures, at its top or one sub-folder down);
 * seqFolder = the sequences folder (image sequences are its sub-folders).
 */
export async function listBackgrounds() {
    try {
        const r = await fetch("/nova_player/backgrounds", { cache: "no-store" });
        const d = await r.json();
        if (!r.ok || d.status !== "success") return { ok: false, message: d.message || `HTTP ${r.status}` };
        return { ok: true, folder: d.folder, seqFolder: d.seqFolder || "", items: d.items || [], folders: d.folders || [] };
    } catch (e) {
        return { ok: false, message: String(e && e.message || e) };
    }
}

// ---------------------------------------------------------------------------
// Bass follower — automatic gain, so the pulse works at any loudness
// ---------------------------------------------------------------------------

function bassLevel(sig) {
    const sr = sig.sampleRate || 48000;
    const n = (sig.freqDb && sig.freqDb.length) || (sig.freq && sig.freq.length) || 0;
    if (!n) return 0;
    const hz = sr / 2 / n;
    const b0 = Math.max(1, Math.floor(30 / hz)), b1 = Math.max(b0 + 1, Math.ceil(160 / hz));
    let acc = 0, cnt = 0;
    for (let b = b0; b < b1 && b < n; b++) {
        let v;
        if (sig.freqDb && sig.freqDb.length === n) {
            const db = sig.freqDb[b];
            v = Number.isFinite(db) ? Math.max(0, Math.min(1, (db + 100) / 70)) : 0;
        } else {
            v = byteToNorm(sig.freq[b]);
        }
        acc += v; cnt++;
    }
    return cnt ? acc / cnt : 0;
}

function follow(store, sig, dt, gain) {
    const raw = sig.playing === false ? (store.bdRaw ?? 0) : bassLevel(sig);
    store.bdRaw = raw;
    // Slow floor and slow peak, judged per track: 2 s peak half-life.
    const lo = store.bdLo ?? raw, hi = store.bdHi ?? raw + 0.1;
    store.bdLo = raw < lo ? raw : lo + (raw - lo) * (dt > 0 ? 1 - Math.pow(0.5, dt / 4) : 0);
    store.bdHi = Math.max(raw, hi * (dt > 0 ? Math.pow(0.5, dt / 2) : 1), store.bdLo + 0.08);
    let rel = (raw - store.bdLo) / (store.bdHi - store.bdLo);
    rel = Math.max(0, Math.min(1.5, Math.pow(Math.max(0, rel), 1.4) * gain / 1.5));
    store.bdRel = rel;                     // un-smoothed: the vibrate effect follows it

    const e = store.bdEnv ?? 0;
    store.bdEnv = e + (rel - e) * (rel > e ? smoothingAlpha(0.3, dt || 1 / 60) : smoothingAlpha(0.85, dt || 1 / 60));

    // Beat: the level jumps well above its recent average.
    const avg = store.bdAvg ?? rel;
    store.bdAvg = avg + (rel - avg) * (dt > 0 ? 1 - Math.pow(0.5, dt / 0.6) : 0);
    store.bdSince = (store.bdSince ?? 1) + dt;
    if (rel - avg > 0.28 && store.bdSince > 0.18) {
        // The tempo, for "Move on the beat": a running average of the time
        // between beats. Only gaps that can be a tempo (50–240 bpm) count, so
        // the silence before the first beat, a break or a missed beat does
        // not make it think the song is slow.
        if (sig.playing !== false && store.bdSince >= 0.25 && store.bdSince <= 1.2) {
            const iv = store.bdBeatIv ?? store.bdSince;
            store.bdBeatIv = iv + (store.bdSince - iv) * 0.3;
        }
        store.bdFlash = 1; store.bdSince = 0;
        if (sig.playing !== false) store.bdBeats = (store.bdBeats || 0) + 1;    // "Next frame on each beat"
    }
    store.bdFlash = (store.bdFlash ?? 0) * Math.exp(-dt * 6);
    return store.bdEnv;
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

// Images and bitmaps have no common name (a bitmap has no src): number them.
const IDS = new WeakMap();
let nextId = 1;
const imageId = img => { let id = IDS.get(img); if (!id) { id = nextId++; IDS.set(img, id); } return id; };

/**
 * Offscreen copy: fitted to the view, blur and saturation baked in. Two slots,
 * so a blend between two frames does not rebake both every draw: when the
 * next frame becomes the current one, its copy is already there.
 *
 * @param avoid  a canvas already used in this draw (the other layer)
 */
function baked(store, img, w, h, fit, blur, sat, dpr, avoid = null) {
    const scale = Math.min(dpr || 1, 2560 / Math.max(1, w));
    const key = `${imageId(img)}|${w}|${h}|${fit}|${blur}|${sat}|${scale.toFixed(3)}`;
    const slots = store.bdBakes || (store.bdBakes = [{}, {}]);
    for (const sl of slots) if (sl.key === key && sl.canvas && sl.img === img) { sl.used = performance.now(); return sl.canvas; }
    const slot = slots.find(sl => sl.canvas !== avoid && !sl.canvas) ||
                 slots.filter(sl => sl.canvas !== avoid).sort((a, b) => (a.used || 0) - (b.used || 0))[0];

    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    let fw = w, fh = h;                                   // the image's drawn size
    if (fit === "contain") {
        const k = Math.min(w / iw, h / ih); fw = iw * k; fh = ih * k;
    } else if (fit === "cover") {
        const k = Math.max(w / iw, h / ih); fw = iw * k; fh = ih * k;
    }
    // A "contain" copy is the image only; the others are exactly the view.
    const cw = fit === "contain" ? fw : w, ch = fit === "contain" ? fh : h;
    const c = slot.canvas || document.createElement("canvas");
    const pw = Math.max(1, Math.round(cw * scale)), ph = Math.max(1, Math.round(ch * scale));
    if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
    const x = c.getContext("2d");
    x.setTransform(scale, 0, 0, scale, 0, 0);
    x.clearRect(0, 0, cw, ch);
    const filters = [];
    if (blur > 0) filters.push(`blur(${blur}px)`);
    if (Math.abs(sat - 1) > 1e-3) filters.push(`saturate(${sat})`);
    x.filter = filters.length ? filters.join(" ") : "none";
    // Overdraw by the blur radius so a blurred edge samples the picture, not
    // transparent space (which would leave a dark rim).
    const pad = fit === "contain" ? 0 : blur * 2;
    const ox = (cw - fw) / 2, oy = (ch - fh) / 2;
    x.drawImage(img, ox - pad, oy - pad, fw + 2 * pad, fh + 2 * pad);
    x.filter = "none";
    c.logicalW = cw; c.logicalH = ch;
    slot.canvas = c; slot.key = key; slot.img = img; slot.used = performance.now();
    return c;
}

/**
 * Draw the background into `rect`. Returns true if a picture was drawn — the
 * renderer then skips its own opaque background.
 *
 * @param gfx    the renderer's gfx (ctx, params, store, now, dpr)
 * @param onReady called when an image finishes loading, to request a redraw
 */
/**
 * Load what the background needs for its first frame at `songTime`, so a
 * recording does not open on black while the first image or sequence frame
 * is still arriving. Resolves true when ready (or nothing to load), false on
 * timeout. `w`, `h`: the size it will be drawn at, in pixels.
 */
export async function primeBackdrop(params, w, h, songTime = 0, timeoutMs = 4000) {
    if (!params || params.bgEnabled !== true) return true;
    if (params.bgSource === "sequence" ? !params.bgFolder : !params.bgImage) return true;
    const c = document.createElement("canvas"); c.width = 2; c.height = 2;
    const gfx = { ctx: c.getContext("2d"), params, store: {}, now: performance.now(), dpr: 1 };
    const sig = { currentTime: songTime, playing: false, levelL: 0, levelR: 0 };
    const t0 = performance.now();
    while (performance.now() - t0 < timeoutMs) {
        gfx.now = performance.now();
        if (drawBackdrop(gfx, { x: 0, y: 0, w, h }, sig)) return true;
        await new Promise(r => setTimeout(r, 40));
    }
    return false;
}

export function drawBackdrop(gfx, rect, sig, onReady) {
    const { ctx, params: p, store } = gfx;
    if (!p || p.bgEnabled !== true) return false;
    let img;
    if (p.bgSource === "sequence") {
        if (!p.bgFolder) return false;
        // Decode at about the shown size (cover needs the wider of the two),
        // in 128 px steps so a resize does not refetch every frame.
        const want = Math.max(rect.w, rect.h * 16 / 9) * Math.max(1, gfx.dpr || 1);
        const decodeW = Math.min(2560, Math.max(256, Math.ceil(want / 128) * 128));
        // The song's clock — or, on an idle node playing the demo, a smooth
        // clock of our own: the demo's playhead is made up, repeats every
        // 18 s and only ticks 15 times a second.
        let songTime = sig.currentTime;
        if (sig.demo) {
            const now = gfx.now || 0;
            const d = store.bdFreeLast === undefined ? 0 : (now - store.bdFreeLast) / 1000;
            store.bdFreeLast = now;
            store.bdFreeT = (store.bdFreeT || 0) + (d > 0 && d < 0.5 ? d : 0);
            songTime = store.bdFreeT;
        }
        img = sequenceImage(store, p, sig, onReady, decodeW, songTime);
    } else {
        if (!p.bgImage) return false;
        img = getImage(p.bgImage, onReady);
    }
    if (!img) return false;

    const now = gfx.now || 0;
    let dt = store.bdLast === undefined ? 0 : (now - store.bdLast) / 1000;
    store.bdLast = now;
    if (!(dt > 0) || dt > 0.5) dt = 0;

    const w = rect.w, h = rect.h, cx = rect.x + w / 2, cy = rect.y + h / 2;
    const fit = p.bgFit === "contain" || p.bgFit === "stretch" ? p.bgFit : "cover";
    const seq = p.bgSource === "sequence";
    const off = baked(store, img, Math.round(w), Math.round(h), fit,
                      Math.max(0, p.bgBlur || 0), p.bgSaturate ?? 1, gfx.dpr);
    const nextImg = seq && p.bgBlend ? store.bdSeqNext : null;
    const offNext = nextImg ? baked(store, nextImg, Math.round(w), Math.round(h), fit,
                                    Math.max(0, p.bgBlur || 0), p.bgSaturate ?? 1, gfx.dpr, off) : null;

    const bass = follow(store, sig, dt, p.bgBassGain ?? 1.5);
    // How hard the music is pushing, 0..1: bass envelope and overall level,
    // smoothed over about half a second. Drives "Speed follows music".
    const lvl = Math.max(sig.levelL ?? 0, sig.levelR ?? 0);
    const push = Math.min(1, 0.65 * Math.min(1, bass) + 0.35 * lvl);
    store.bdDrive = (store.bdDrive ?? push) + (push - (store.bdDrive ?? push)) * (dt > 0 ? 1 - Math.pow(0.5, dt / 0.35) : 0);
    store.bdDriveAvg = (store.bdDriveAvg ?? push) + (push - (store.bdDriveAvg ?? push)) * (dt > 0 ? 1 - Math.pow(0.5, dt / 8) : 0);
    const t = now / 1000;

    // Motion, all accumulated from dt so a speed change never jumps.
    const drift = p.bgDrift || 0;
    store.bdDriftPh = (store.bdDriftPh || 0) + dt * (0.04 + 0.08 * drift);
    store.bdRot = ((store.bdRot || 0) + dt * (p.bgSpin || 0) * Math.PI / 180) % (Math.PI * 2);
    store.bdHuePh = ((store.bdHuePh || 0) + dt * (p.bgHue || 0)) % 360;

    let ox = 0, oy = 0;
    let zoom = 1 + (p.bgPulse || 0) * bass;
    if (drift > 0) {
        const ph = store.bdDriftPh;
        ox += Math.sin(ph * 0.71) * w * 0.035 * drift;
        oy += Math.cos(ph * 0.53) * h * 0.035 * drift;
        zoom *= 1 + 0.06 * drift * (0.5 + 0.5 * Math.sin(ph * 0.37));
    }
    const shake = p.bgShake || 0;
    store.bdShakeX = store.bdShakeY = 0;
    if (shake > 0) {
        // Vibrate 0: a smooth wobble that swells with the bass envelope.
        // Vibrate 1: a buzz — the picture jumps back and forth every frame by
        // a random amount, and the amount follows the bass as it hits instead
        // of its smoothed envelope, so it rattles on each note.
        const v = Math.max(0, Math.min(1, p.bgShakeBuzz || 0));
        const level = Math.min(1, bass * (1 - v) + (store.bdRel ?? bass) * v);
        const f = 1 + 5 * v;
        let sx = (Math.sin(t * 37.1 * f) + Math.sin(t * 23.7 * f + 1.3)) / 2;
        let sy = (Math.sin(t * 31.3 * f + 0.7) + Math.sin(t * 19.9 * f + 2.1)) / 2;
        if (v > 0 && dt > 0) {
            // Back and forth every frame (the fastest motion a screen can
            // show), with a random size so it rattles rather than ticks.
            store.bdVib = -(store.bdVib || 1);
            const jx = store.bdVib * (0.55 + 0.45 * Math.random());
            const jy = -store.bdVib * (0.55 + 0.45 * Math.random()) * (Math.random() < 0.5 ? 1 : -1);
            sx = sx * (1 - v) + jx * v;
            sy = sy * (1 - v) + jy * v;
        }
        store.bdShakeX = shake * level * sx;
        store.bdShakeY = shake * level * sy;
        ox += store.bdShakeX;
        oy += store.bdShakeY;
    }
    const rot = store.bdRot;
    if (fit !== "contain") {
        // Never reveal an edge: zoom just enough to cover the offset and turn.
        const need = 1 + 2 * Math.max(Math.abs(ox) / w, Math.abs(oy) / h);
        const c = Math.abs(Math.cos(rot)), s = Math.abs(Math.sin(rot));
        const turn = Math.max((w * c + h * s) / w, (w * s + h * c) / h);
        zoom = Math.max(zoom, need * turn);
    }

    ctx.save();
    ctx.beginPath(); ctx.rect(rect.x, rect.y, w, h); ctx.clip();
    if (fit === "contain") { ctx.fillStyle = "#000"; ctx.fillRect(rect.x, rect.y, w, h); }
    ctx.translate(cx + ox, cy + oy);
    if (rot) ctx.rotate(rot);
    ctx.scale(zoom, zoom);
    if (p.bgHue > 0) ctx.filter = `hue-rotate(${store.bdHuePh.toFixed(1)}deg)`;
    // Ken Burns: each frame (or the single image) slowly zooms and pans, a
    // direction per frame from a hash of its number. With blending, a frame
    // moves through its whole visible time, crossfades included.
    const kb = p.bgKenBurns === true ? Math.max(0.02, Math.min(0.3, p.bgKenZoom ?? 0.12)) : 0;
    const layer = (canvas, lin, g, alpha) => {
        ctx.save();
        if (kb > 0) {
            const hsh = fract(Math.sin((lin + 1) * 12.9898) * 43758.5453);
            const zoomIn = hsh < 0.5, ang = hsh * Math.PI * 4;
            const s = 1 + kb * (0.5 + 0.5 * (zoomIn ? g : 1 - g));
            const amp = kb * 0.25 * (2 * g - 1);
            ctx.translate(Math.cos(ang) * w * amp, Math.sin(ang) * h * amp);
            ctx.scale(s, s);
        }
        if (alpha < 1) ctx.globalAlpha = alpha;
        ctx.drawImage(canvas, -canvas.logicalW / 2, -canvas.logicalH / 2, canvas.logicalW, canvas.logicalH);
        ctx.restore();
    };
    if (seq) {
        const lin = store.bdSeqLin ?? 0, frac = store.bdSeqFrac ?? 0;
        const span = p.bgBlend ? 2 : 1;
        layer(off, lin, Math.min(1, (frac + (p.bgBlend ? 1 : 0)) / span), 1);
        if (offNext) layer(offNext, lin + 1, frac / span, frac);
    } else {
        // A single picture: a slow back-and-forth over 20 s.
        store.bdKbT = (store.bdKbT || 0) + dt;
        const ph = (store.bdKbT / 20) % 2;
        layer(off, 0, ph < 1 ? ph : 2 - ph, 1);
    }
    ctx.filter = "none";
    ctx.restore();

    ctx.save();
    ctx.beginPath(); ctx.rect(rect.x, rect.y, w, h); ctx.clip();
    const flash = (p.bgFlash || 0) * (store.bdFlash || 0);
    if (flash > 0.01) {
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = `rgba(255,255,255,${(0.3 * flash).toFixed(3)})`;
        ctx.fillRect(rect.x, rect.y, w, h);
        ctx.globalCompositeOperation = "source-over";
    }
    const dim = p.bgDim ?? 0.35;
    if (dim > 0) { ctx.fillStyle = `rgba(0,0,0,${dim})`; ctx.fillRect(rect.x, rect.y, w, h); }
    const vig = p.bgVignette ?? 0.35;
    if (vig > 0) {
        const vk = `${w}|${h}|${vig}|${rect.x}|${rect.y}`;
        if (store.bdVigKey !== vk) {
            const g = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.25, cx, cy, Math.hypot(w, h) / 2);
            g.addColorStop(0, "rgba(0,0,0,0)");
            g.addColorStop(1, `rgba(0,0,0,${(0.85 * vig).toFixed(3)})`);
            store.bdVig = g; store.bdVigKey = vk;
        }
        ctx.fillStyle = store.bdVig;
        ctx.fillRect(rect.x, rect.y, w, h);
    }
    ctx.restore();
    return true;
}
