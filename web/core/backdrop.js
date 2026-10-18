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

const S = "background";

/** Merged into the params of every renderer with `backdrop: true`. */
export const BACKDROP_PARAMS = {
    bgEnabled:  { type: "toggle", default: false, label: "Show background", section: S },
    bgSource:   { type: "select", default: "image", label: "Source", section: S,
                  options: [{ value: "image", label: "Image" },
                            { value: "sequence", label: "Sequence" }] },
    bgImage:    { type: "image",  default: "",    label: "Image", section: S },
    bgFolder:   { type: "folder", default: "",    label: "Sequence folder", section: S },
    bgFps:      { type: "range", min: 1, max: 60, step: 1, default: 24, label: "Playback fps", section: S },
    bgLoop:     { type: "toggle", default: true, label: "Loop the sequence", section: S },
    bgFit:      { type: "select", default: "cover", label: "Fit", section: S,
                  options: [{ value: "cover", label: "Fill (crop)" },
                            { value: "contain", label: "Whole image" },
                            { value: "stretch", label: "Stretch" }] },
    bgDim:      { type: "range", min: 0, max: 0.95, step: 0.01, default: 0.35, label: "Darken", section: S },
    bgBlur:     { type: "range", min: 0, max: 40, step: 1, default: 0, label: "Blur (px)", section: S },
    bgSaturate: { type: "range", min: 0, max: 2, step: 0.05, default: 1, label: "Saturation", section: S },
    bgVignette: { type: "range", min: 0, max: 1, step: 0.05, default: 0.35, label: "Vignette", section: S },
    bgPulse:    { type: "range", min: 0, max: 0.25, step: 0.005, default: 0.05, label: "Bass zoom pulse", section: S },
    bgBassGain: { type: "range", min: 0.5, max: 4, step: 0.1, default: 1.5, label: "Bass sensitivity", section: S },
    bgFlash:    { type: "range", min: 0, max: 1, step: 0.05, default: 0, label: "Beat flash", section: S },
    bgShake:    { type: "range", min: 0, max: 24, step: 1, default: 0, label: "Bass shake (px)", section: S },
    bgShakeBuzz:{ type: "range", min: 0, max: 1, step: 0.05, default: 0, label: "Shake vibrate", section: S },
    bgDrift:    { type: "range", min: 0, max: 1, step: 0.05, default: 0, label: "Slow drift", section: S },
    bgSpin:     { type: "range", min: -10, max: 10, step: 0.5, default: 0, label: "Slow rotate (°/s)", section: S },
    bgHue:      { type: "range", min: 0, max: 90, step: 1, default: 0, label: "Colour cycle (°/s)", section: S },
};

// ---------------------------------------------------------------------------
// Image loading — one cache per page, shared by every player
// ---------------------------------------------------------------------------

const IMAGES = new Map();          // name -> { img, state: "loading" | "ready" | "error" }

export function imageUrl(name) {
    return `/nova_player/backgrounds/file/${encodeURIComponent(name)}`;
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
const FRAMES = new Map();          // url -> { img, state, used }  (insertion = LRU order)
/** Decoded frames kept at once, across every player on the page. */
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

function touchFrame(url, onReady) {
    let e = FRAMES.get(url);
    if (e) { FRAMES.delete(url); FRAMES.set(url, e); return e; }   // most recent last
    const img = new Image();
    img.decoding = "async";
    e = { img, state: "loading" };
    FRAMES.set(url, e);
    img.onload = () => {
        // decode() off the main thread where supported, so the draw never stalls.
        const fin = () => { e.state = "ready"; if (onReady) try { onReady(); } catch { /* closed */ } };
        if (img.decode) img.decode().then(fin, fin); else fin();
    };
    img.onerror = () => { e.state = "error"; };
    img.src = url;
    return e;
}

function trimFrames(keep) {
    for (const [url, e] of FRAMES) {
        if (FRAMES.size <= FRAME_CACHE) break;
        if (keep.has(url)) continue;
        e.img.onload = e.img.onerror = null;
        e.img.src = "";                 // cancel a pending load, release memory
        FRAMES.delete(url);
    }
}

/** An evicted frame has its src cleared; drawing it would throw. */
const usable = img => !!img && img.complete && img.naturalWidth > 0;

/** Which frame the song is on, or -1 past the end of a sequence that does not loop. */
export function frameIndex(songTime, fps, count, loop) {
    if (!(count > 0)) return -1;
    const i = Math.floor(Math.max(0, songTime || 0) * Math.max(1, fps || 1) + 1e-6);
    if (loop) return i % count;
    return Math.min(i, count - 1);
}

/**
 * The image to show for this moment of the song: the exact frame if it is
 * decoded, else the newest decoded frame before it. Queues the frames ahead.
 */
function sequenceImage(store, p, sig, onReady) {
    const frames = getFrameList(p.bgFolder, onReady);
    if (!frames) return usable(store.bdSeqImg) && store.bdSeqFolder === p.bgFolder ? store.bdSeqImg : null;
    const fps = Math.max(1, Math.min(60, p.bgFps || 24));
    const loop = p.bgLoop !== false;
    const n = frames.length;
    const at = frameIndex(sig.currentTime, fps, n, loop);
    store.bdSeqIndex = at;
    if (at < 0) return null;

    // Look ahead ~1.5 s (at least 6, at most 48 frames) and one behind.
    const ahead = Math.max(6, Math.min(48, Math.round(fps * 1.5)));
    const keep = new Set();
    let best = null;
    for (let k = -1; k <= ahead; k++) {
        let j = at + k;
        if (j < 0) continue;
        if (j >= n) { if (!loop) break; j %= n; }
        const url = frameUrl(p.bgFolder, frames[j]);
        keep.add(url);
        // Request in order of need; the browser queues them.
        // While playing the next frame comes anyway; paused (after a seek), ask
        // for one redraw when the exact frame arrives.
        const e = touchFrame(url, k === 0 && !sig.playing ? onReady : null);
        if (k <= 0 && e.state === "ready") best = e.img;   // the exact frame wins (k = 0 is last)
    }
    if (!best) {
        // Behind (slow disk, or just seeked): the newest decoded frame before
        // the playhead, else the first decoded one ahead of it.
        for (let k = 2; k <= ahead * 2 && !best; k++) {
            let j = at - k;
            if (j < 0) { if (!loop) break; j = ((j % n) + n) % n; }
            const u = frameUrl(p.bgFolder, frames[j]), e = FRAMES.get(u);
            if (e && e.state === "ready") { best = e.img; keep.add(u); }
        }
        for (let k = 1; k <= ahead && !best; k++) {
            let j = at + k;
            if (j >= n) { if (!loop) break; j %= n; }
            const e = FRAMES.get(frameUrl(p.bgFolder, frames[j]));
            if (e && e.state === "ready") best = e.img;
        }
    }
    trimFrames(keep);
    if (best) { store.bdSeqImg = best; store.bdSeqFolder = p.bgFolder; return best; }
    // Not ready yet: keep what was on screen (same folder), so it never blinks.
    return usable(store.bdSeqImg) && store.bdSeqFolder === p.bgFolder ? store.bdSeqImg : null;
}

/** For tests: how many frames are held right now. */
export const _frameCacheSize = () => FRAMES.size;

/** Forget frame lists and frames, so files changed on disk are read again. */
export function forgetSequences() {
    FOLDERS.clear();
    for (const e of FRAMES.values()) { e.img.onload = e.img.onerror = null; e.img.src = ""; }
    FRAMES.clear();
    bust = Date.now().toString(36);
}

/** { ok, folder, items: [{ name, bytes }], folders: [{ name, frames, first, last }] } */
export async function listBackgrounds() {
    try {
        const r = await fetch("/nova_player/backgrounds", { cache: "no-store" });
        const d = await r.json();
        if (!r.ok || d.status !== "success") return { ok: false, message: d.message || `HTTP ${r.status}` };
        return { ok: true, folder: d.folder, items: d.items || [], folders: d.folders || [] };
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
    if (rel - avg > 0.28 && store.bdSince > 0.18) { store.bdFlash = 1; store.bdSince = 0; }
    store.bdFlash = (store.bdFlash ?? 0) * Math.exp(-dt * 6);
    return store.bdEnv;
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** Offscreen copy: fitted to the view, blur and saturation baked in. */
function baked(store, img, w, h, fit, blur, sat, dpr) {
    const scale = Math.min(dpr || 1, 2560 / Math.max(1, w));
    const key = `${img.src}|${w}|${h}|${fit}|${blur}|${sat}|${scale.toFixed(3)}`;
    if (store.bdKey === key && store.bdCanvas && store.bdImg === img) return store.bdCanvas;

    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    let fw = w, fh = h;                                   // the image's drawn size
    if (fit === "contain") {
        const k = Math.min(w / iw, h / ih); fw = iw * k; fh = ih * k;
    } else if (fit === "cover") {
        const k = Math.max(w / iw, h / ih); fw = iw * k; fh = ih * k;
    }
    // A "contain" copy is the image only; the others are exactly the view.
    const cw = fit === "contain" ? fw : w, ch = fit === "contain" ? fh : h;
    const c = store.bdCanvas || document.createElement("canvas");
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
    store.bdCanvas = c; store.bdKey = key; store.bdImg = img;
    return c;
}

/**
 * Draw the background into `rect`. Returns true if a picture was drawn — the
 * renderer then skips its own opaque background.
 *
 * @param gfx    the renderer's gfx (ctx, params, store, now, dpr)
 * @param onReady called when an image finishes loading, to request a redraw
 */
export function drawBackdrop(gfx, rect, sig, onReady) {
    const { ctx, params: p, store } = gfx;
    if (!p || p.bgEnabled !== true) return false;
    let img;
    if (p.bgSource === "sequence") {
        if (!p.bgFolder) return false;
        img = sequenceImage(store, p, sig, onReady);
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
    const off = baked(store, img, Math.round(w), Math.round(h), fit,
                      Math.max(0, p.bgBlur || 0), p.bgSaturate ?? 1, gfx.dpr);

    const bass = follow(store, sig, dt, p.bgBassGain ?? 1.5);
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
    ctx.drawImage(off, -off.logicalW / 2, -off.logicalH / 2, off.logicalW, off.logicalH);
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
