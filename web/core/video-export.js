/**
 * video-export.js — save the visualisation, with the song, as a video file.
 *
 * Press Record in the drawer's "Video" section: the song plays (from the start
 * by default) and every frame of the active view is drawn a second time into
 * an offscreen canvas at the chosen size. That canvas and the song's audio go
 * into a MediaRecorder; when the song ends (or Stop is pressed) the file is
 * finished and downloaded by the browser.
 *
 * WHAT IS RECORDED
 *
 * - Only the visualisation: no buttons, meters, badge row or drawer.
 * - The song exactly as decoded, tapped before the player's volume and mute,
 *   so the file has full level even if the player is turned down.
 * - In real time. A 4-minute song takes 4 minutes. Pausing the song pauses
 *   the recording; seeking jumps in the video too.
 *
 * WHY A SECOND DRAW
 *
 * Copying pixels out of the node's canvas would record at the node's size, and
 * would record whatever is on top of it. Drawing the renderer again into its
 * own canvas gives a clean frame at 1080p however small the node is. The
 * offscreen canvas is drawn at the node's *proportions* and scaled up (see
 * videoScale), so a view looks the same in the file as in the node, only
 * sharper — line widths and text sizes keep their relationship to the picture.
 *
 * FORMAT
 *
 * MP4 (H.264 + AAC) where the browser can record it (recent Chrome / Edge /
 * the ComfyUI desktop app), otherwise WebM (VP9 or VP8 + Opus), which every
 * Chromium and Firefox can record. "Auto" picks H.264 MP4 when available and
 * WebM otherwise — never VP9-in-MP4, which plain Chromium would produce for a
 * bare "video/mp4" and which QuickTime and many editors cannot open.
 */

/** Output sizes. `null` = the visualisation's own size in the node (×2 for sharpness). */
export const VIDEO_SIZES = {
    node:     { label: "Node ×2", wh: null },
    "720p":   { label: "720p", wh: [1280, 720] },
    "1080p":  { label: "1080p", wh: [1920, 1080] },
    "1440p":  { label: "1440p", wh: [2560, 1440] },
    "2160p":  { label: "4K", wh: [3840, 2160] },
    square:   { label: "Square", wh: [1080, 1080] },
    vertical: { label: "Vertical", wh: [1080, 1920] },
};

export const TITLE_POSITIONS = ["bottom-left", "bottom-center", "top-left", "center"];
export const LOGO_CORNERS = ["bottom-right", "top-right", "top-left", "bottom-left"];
export const SAVE_TO = ["download", "output", "both"];

/**
 * Fonts for the title and artist. Each has fallbacks, because the font has to
 * be installed on the computer running the browser: Windows, macOS and Linux
 * each have a different set. "custom" uses any installed font typed by name.
 */
export const TITLE_FONTS = {
    sans:      { label: "Sans (default)", css: '"Segoe UI", "Helvetica Neue", Arial, "Liberation Sans", sans-serif' },
    arial:     { label: "Arial", css: 'Arial, "Liberation Sans", Helvetica, sans-serif' },
    verdana:   { label: "Verdana", css: 'Verdana, "DejaVu Sans", sans-serif' },
    trebuchet: { label: "Trebuchet", css: '"Trebuchet MS", "Lucida Grande", sans-serif' },
    heavy:     { label: "Arial Black", css: '"Arial Black", "Arial Bold", Gadget, sans-serif', weight: 900 },
    impact:    { label: "Impact", css: 'Impact, Haettenschweiler, "Arial Narrow Bold", "DejaVu Sans Condensed", sans-serif' },
    serif:     { label: "Georgia", css: 'Georgia, "DejaVu Serif", serif' },
    times:     { label: "Times", css: '"Times New Roman", Times, "Liberation Serif", serif' },
    palatino:  { label: "Palatino", css: '"Palatino Linotype", Palatino, "Book Antiqua", "URW Palladio L", serif' },
    mono:      { label: "Typewriter", css: '"Courier New", Courier, "Liberation Mono", monospace' },
    script:    { label: "Script", css: '"Brush Script MT", "Segoe Script", "URW Chancery L", cursive' },
    comic:     { label: "Comic", css: '"Comic Sans MS", "Comic Neue", cursive' },
    custom:    { label: "Other (type a name)", css: "" },
};

/** CSS font-family for a font key (and the typed name, for "custom"). */
export function fontFamily(key, customName) {
    if (key === "custom") {
        const name = String(customName || "").replace(/[^\p{L}\p{N} _-]/gu, "").trim();
        return name ? `"${name}", ${TITLE_FONTS.sans.css}` : TITLE_FONTS.sans.css;
    }
    return (TITLE_FONTS[key] || TITLE_FONTS.sans).css;
}

export const DEFAULT_VIDEO = Object.freeze({
    size: "1080p",
    fps: 30,
    mbps: 0,                 // 0 = YouTube's recommendation for the size and fps
    format: "auto",
    fromStart: true,
    // Optional extras, all off by default.
    offline: false,          // render faster than real time (WebM)
    fade: false, fadeSec: 2,
    title: false, titleText: "", artistText: "", titlePos: "bottom-left", titleHold: 8,
    titleFont: "sans", titleFontName: "", titleSize: 100, titleColor: "#ffffff",
    artistFont: "sans", artistFontName: "", artistSize: 100, artistColor: "#dbdbdb",
    logo: false, logoImage: "", logoCorner: "bottom-right", logoSize: 12, logoOpacity: 0.8,
    saveTo: "download",
});

const str = (v, max = 200) => (typeof v === "string" ? v.slice(0, max) : null);
const num = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : null);

/** Coerce saved options into range. */
export function normaliseVideo(v) {
    const o = { ...DEFAULT_VIDEO };
    if (!v || typeof v !== "object") return o;
    if (typeof v.size === "string" && VIDEO_SIZES[v.size]) o.size = v.size;
    if (v.fps === 24 || v.fps === 30 || v.fps === 60) o.fps = v.fps;
    if (v.mbps === 0) o.mbps = 0;
    else if (num(v.mbps, 2, 80) !== null) o.mbps = num(v.mbps, 2, 80);
    if (v.format === "auto" || v.format === "mp4" || v.format === "webm") o.format = v.format;
    for (const k of ["fromStart", "offline", "fade", "title", "logo"]) if (typeof v[k] === "boolean") o[k] = v[k];
    if (num(v.fadeSec, 0.5, 10) !== null) o.fadeSec = num(v.fadeSec, 0.5, 10);
    if (str(v.titleText) !== null) o.titleText = str(v.titleText);
    if (str(v.artistText) !== null) o.artistText = str(v.artistText);
    if (TITLE_POSITIONS.includes(v.titlePos)) o.titlePos = v.titlePos;
    if (num(v.titleHold, 0, 600) !== null) o.titleHold = num(v.titleHold, 0, 600);
    for (const who of ["title", "artist"]) {
        if (TITLE_FONTS[v[who + "Font"]]) o[who + "Font"] = v[who + "Font"];
        if (str(v[who + "FontName"], 80) !== null) o[who + "FontName"] = str(v[who + "FontName"], 80);
        if (num(v[who + "Size"], 30, 300) !== null) o[who + "Size"] = num(v[who + "Size"], 30, 300);
        if (typeof v[who + "Color"] === "string" && /^#[0-9a-f]{6}$/i.test(v[who + "Color"])) o[who + "Color"] = v[who + "Color"].toLowerCase();
    }
    if (str(v.logoImage, 255) !== null) o.logoImage = str(v.logoImage, 255);
    if (LOGO_CORNERS.includes(v.logoCorner)) o.logoCorner = v.logoCorner;
    if (num(v.logoSize, 3, 40) !== null) o.logoSize = num(v.logoSize, 3, 40);
    if (num(v.logoOpacity, 0.1, 1) !== null) o.logoOpacity = num(v.logoOpacity, 0.1, 1);
    if (SAVE_TO.includes(v.saveTo)) o.saveTo = v.saveTo;
    return o;
}

/**
 * Video bit rate in Mbit/s. 0 ("YouTube") = YouTube's recommended upload rate
 * for the frame size and rate, with 50 % headroom: a real-time browser
 * encoder needs more bits than an offline one for the same look, and YouTube
 * re-encodes anyway, so too few bits is the only real mistake.
 */
export function videoMbps(o, w, h) {
    if (o.mbps > 0) return o.mbps;
    const short = Math.min(w, h), hi = o.fps > 30;
    const rec = short >= 2160 ? (hi ? 68 : 45) : short >= 1440 ? (hi ? 24 : 16)
              : short >= 1080 ? (hi ? 12 : 8) : short >= 720 ? (hi ? 7.5 : 5) : (hi ? 4 : 2.5);
    return Math.round(rec * 1.5 * 10) / 10;
}

// ---------------------------------------------------------------------------
// Overlays: fade, title, logo — drawn on top of the finished frame
// ---------------------------------------------------------------------------

/**
 * Fade factor 0..1 for the picture and the sound. Fades in over the first
 * fadeSec of the recording, and out over the song's last fadeSec when the
 * song's length is known.
 *
 * @param recT   seconds since the recording started
 * @param songT  the song's playhead
 * @param dur    the song's length (0 = unknown, no fade-out)
 */
export function fadeFactor(o, recT, songT, dur) {
    if (!o.fade) return 1;
    const f = Math.max(0.5, o.fadeSec || 2);
    let k = Math.min(1, Math.max(0, recT / f));
    if (dur > 0) k = Math.min(k, Math.max(0, (dur - songT) / f));
    return k;
}

/** Title opacity at recT: in over 0.8 s, held, out over 1.2 s (titleHold 0 = always). */
export function titleAlpha(o, recT) {
    const fin = Math.min(1, Math.max(0, recT / 0.8));
    if (!(o.titleHold > 0)) return fin;
    const out = 1 - Math.min(1, Math.max(0, (recT - o.titleHold) / 1.2));
    return Math.min(fin, out);
}

/** The title to show: the typed one, else the song's file name without its extension. */
export function titleText(o, songName) {
    const typed = (o.titleText || "").trim();
    if (typed) return typed;
    return String(songName || "").split(/[\\/]/).pop().replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim();
}

/**
 * Draw the title and the logo into a rectangle (the whole frame for a video,
 * the visualisation for the node's preview). Pixel units; the caller has
 * reset any transform.
 *
 * @param s  { recT, songName, logoImg }
 */
export function drawOverlays(ctx, x, y, w, h, o, s) {
    const m = Math.round(h * 0.05);
    if (o.logo && s.logoImg && (s.logoImg.naturalWidth || s.logoImg.width)) {
        const iw = s.logoImg.naturalWidth || s.logoImg.width, ih = s.logoImg.naturalHeight || s.logoImg.height;
        const lw = Math.max(8, w * (o.logoSize || 12) / 100), lh = lw * ih / iw;
        const right = o.logoCorner.endsWith("right"), bottom = o.logoCorner.startsWith("bottom");
        const lx = right ? x + w - m - lw : x + m, ly = bottom ? y + h - m - lh : y + m;
        ctx.save();
        ctx.globalAlpha = o.logoOpacity ?? 0.8;
        ctx.drawImage(s.logoImg, lx, ly, lw, lh);
        ctx.restore();
    }
    if (o.title) {
        const a = titleAlpha(o, s.recT ?? 1);
        const title = titleText(o, s.songName), artist = (o.artistText || "").trim();
        if (a > 0.004 && (title || artist)) {
            // Sizes are % of the default (6 % / 3.6 % of the frame height), so
            // a setting looks the same at 720p and at 4K.
            const ts = Math.max(6, Math.round(h * 0.06 * (o.titleSize ?? 100) / 100));
            const as = Math.max(6, Math.round(h * 0.036 * (o.artistSize ?? 100) / 100));
            const tf = TITLE_FONTS[o.titleFont] || TITLE_FONTS.sans, af = TITLE_FONTS[o.artistFont] || TITLE_FONTS.sans;
            const gap = Math.max(as * 1.35, ts * 0.25 + as);
            const centre = o.titlePos === "bottom-center" || o.titlePos === "center";
            const top = o.titlePos === "top-left";
            const block = (title ? ts : 0) + (artist ? gap : 0);
            let ty = top ? y + m + ts : o.titlePos === "center" ? y + h / 2 - block / 2 + ts : y + h - m - (artist ? gap : 0);
            if (!title) ty = top ? y + m + as : o.titlePos === "center" ? y + h / 2 + as * 0.35 : y + h - m;   // artist only
            const tx = centre ? x + w / 2 : x + m;
            ctx.save();
            ctx.globalAlpha = a;
            ctx.textAlign = centre ? "center" : "left";
            ctx.textBaseline = "alphabetic";
            ctx.shadowColor = "rgba(0,0,0,0.75)";
            ctx.shadowBlur = Math.round(Math.max(ts, as) * 0.35);
            ctx.shadowOffsetY = Math.round(Math.max(ts, as) * 0.06);
            if (title) {
                ctx.font = `${tf.weight || 700} ${ts}px ${fontFamily(o.titleFont, o.titleFontName)}`;
                ctx.fillStyle = o.titleColor || "#ffffff";
                ctx.fillText(title, tx, ty, w - 2 * m);
            }
            if (artist) {
                ctx.font = `${af.weight || 500} ${as}px ${fontFamily(o.artistFont, o.artistFontName)}`;
                ctx.fillStyle = o.artistColor || "#dbdbdb";
                ctx.fillText(artist, tx, title ? ty + gap : ty, w - 2 * m);
            }
            ctx.restore();
        }
    }
}

// H.264 + AAC: the MP4 that plays everywhere (QuickTime, phones, editors).
const MP4 = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
             "video/mp4;codecs=avc1,mp4a"];
// A browser without an H.264 encoder (plain Chromium) still says yes to bare
// "video/mp4" and writes VP9 inside it, which many players refuse. Used only
// when MP4 is asked for by name and nothing better exists.
const MP4_ANY = ["video/mp4"];
const WEBM = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];

const supported = t => {
    try { return typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t); }
    catch { return false; }
};

/** Which containers this browser can record. */
export function videoFormats() {
    return { mp4: MP4.some(supported), webm: WEBM.some(supported),
             available: typeof MediaRecorder !== "undefined" &&
                        typeof HTMLCanvasElement !== "undefined" &&
                        !!HTMLCanvasElement.prototype.captureStream };
}

/** The MIME type to record with, or null if none works. */
export function pickMime(format = "auto") {
    const order = format === "webm" ? WEBM : format === "mp4" ? [...MP4, ...MP4_ANY] : [...MP4, ...WEBM];
    return order.find(supported) || null;
}

export const extFor = mime => (mime && mime.startsWith("video/mp4") ? "mp4" : "webm");

/** Pixel size of the file for the given option and the node's visualisation rect. */
export function videoSize(size, visW, visH) {
    const s = VIDEO_SIZES[size] || VIDEO_SIZES[DEFAULT_VIDEO.size];
    if (s.wh) return { w: s.wh[0], h: s.wh[1] };
    // Encoders want even dimensions.
    const even = n => Math.max(2, Math.round(n / 2) * 2);
    return { w: even(Math.min(3840, visW * 2)), h: even(Math.min(2160, visH * 2)) };
}

/**
 * Scale from the drawing's logical size to the file's pixels: the logical
 * height is the node's visualisation height (within 240..1080), so a view is
 * laid out as it is in the node and only rendered sharper.
 */
export function videoScale(fileH, visH) {
    const logical = Math.max(240, Math.min(1080, visH || 480));
    return fileH / logical;
}

/** A filesystem-friendly name: "<song>_<view>_<yyyymmdd-hhmmss>.<ext>". */
export function videoFileName(songName, view, ext, date = new Date()) {
    const base = String(songName || "nova-player").split(/[\\/]/).pop().replace(/\.[^.]+$/, "")
        .replace(/[^0-9A-Za-z _\-.()]/g, "").replace(/\s+/g, " ").trim().slice(0, 80) || "nova-player";
    const p = n => String(n).padStart(2, "0");
    const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
    return `${base}_${view}_${stamp}.${ext}`;
}

/**
 * One recording: an offscreen canvas, its stream, the song's audio stream,
 * and a MediaRecorder writing chunks to memory.
 */
export class VideoRecording {
    /**
     * @param {object} o { width, height, fps, mbps, mime, audio: MediaStream|null }
     */
    constructor(o) {
        this.width = o.width;
        this.height = o.height;
        this.fps = o.fps;
        this.mime = o.mime;
        this.canvas = document.createElement("canvas");
        this.canvas.width = o.width;
        this.canvas.height = o.height;
        this.ctx = this.canvas.getContext("2d", { alpha: false });
        this.ctx.fillStyle = "#000";
        this.ctx.fillRect(0, 0, o.width, o.height);
        this.chunks = [];
        this.bytes = 0;
        this.state = "idle";
        this.startedAt = 0;
        this.pausedMs = 0;
        this._pausedAt = 0;

        // Frame rate 0 + requestFrame(): a frame is taken exactly when one has
        // been drawn (pushFrame). With a fixed rate, Chromium takes frames from
        // a canvas that is not in the page only now and then — a 3 s test
        // recording came out with 3 frames.
        const stream = this.canvas.captureStream(0);
        this._track = stream.getVideoTracks()[0];
        this._lastFrame = -Infinity;
        if (o.audio) for (const t of o.audio.getAudioTracks()) stream.addTrack(t);
        this.stream = stream;
        this.hasAudio = !!(o.audio && o.audio.getAudioTracks().length);
        this.rec = new MediaRecorder(stream, {
            mimeType: o.mime,
            videoBitsPerSecond: Math.round((o.mbps || 12) * 1e6),
            audioBitsPerSecond: 192000,
        });
        this.rec.ondataavailable = e => {
            if (e.data && e.data.size) { this.chunks.push(e.data); this.bytes += e.data.size; }
        };
        this._done = new Promise((resolve, reject) => {
            this.rec.onstop = () => resolve(new Blob(this.chunks, { type: this.mime.split(";")[0] }));
            this.rec.onerror = e => reject(e.error || new Error("Recording failed"));
        });
    }

    /**
     * Arm the recording. The MediaRecorder itself starts on the first real
     * frame (pushFrame): started here, it captured the empty black canvas as
     * the file's first frame — and YouTube may pick that as the thumbnail.
     */
    start() {
        this.state = "armed";
    }

    _begin() {
        // Chunks every second: a crash loses at most the last second, and
        // memory is not one ever-growing buffer.
        this.rec.start(1000);
        this.state = "recording";
        this.startedAt = performance.now();
    }

    pause() {
        if (this.state !== "recording") return;
        try { this.rec.pause(); } catch { /* already stopping */ }
        this.state = "paused";
        this._pausedAt = performance.now();
    }

    resume() {
        if (this.state !== "paused") return;
        try { this.rec.resume(); } catch { /* already stopping */ }
        this.pausedMs += performance.now() - this._pausedAt;
        this.state = "recording";
    }

    /**
     * Hand the frame just drawn to the encoder, at most `fps` times a second.
     * Returns false when skipped (too soon), so the caller can skip drawing too.
     */
    due(now = performance.now()) {
        if (this.state === "armed") return true;
        if (this.state === "warming") return now - this._lastFrame >= 1000 / this.fps - 4;
        return this.state === "recording" && now - this._lastFrame >= 1000 / this.fps - 4;
    }

    pushFrame(now = performance.now()) {
        // Two steps: the first real frame goes to the track before the
        // recorder starts ("warming"), and the recorder starts on the next.
        // Started on the very first one, Chromium still wrote a black frame
        // first: the track had no picture yet when encoding began.
        if (this.state === "warming") this._begin();
        else if (this.state === "armed") this.state = "warming";
        this._lastFrame = Math.max(this._lastFrame + 1000 / this.fps, now - 1000 / this.fps);
        if (this._lastFrame > now) this._lastFrame = now;
        try { this._track?.requestFrame?.(); } catch { /* track ended */ }
        this.frames = (this.frames || 0) + 1;
    }

    /** Seconds of video so far (pauses excluded). */
    get seconds() {
        if (!this.startedAt) return 0;
        const now = this.state === "paused" ? this._pausedAt : performance.now();
        return Math.max(0, (now - this.startedAt - this.pausedMs) / 1000);
    }

    /** Finish the file. Resolves with the Blob. */
    stop() {
        if (this.state === "stopping" || this.state === "done") return this._done;
        if (this.state === "armed" || this.state === "warming") { this.state = "done"; this.cancel(); return Promise.resolve(new Blob([], { type: this.mime.split(";")[0] })); }
        this.state = "stopping";
        try { if (this.rec.state !== "inactive") this.rec.stop(); } catch { /* inactive */ }
        for (const t of this.stream.getVideoTracks()) t.stop();
        return this._done.finally(() => { this.state = "done"; });
    }

    /** Throw it away. */
    cancel() {
        this.rec.ondataavailable = null;
        try { if (this.rec.state !== "inactive") this.rec.stop(); } catch { /* inactive */ }
        for (const t of this.stream.getVideoTracks()) t.stop();
        this.chunks = [];
        this.state = "done";
    }
}

/** Ask the browser to save a Blob under a name. Returns the object URL (keep it for "download again"). */
export function downloadBlob(blob, name, url = null) {
    const href = url || URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return href;
}
