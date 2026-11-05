/**
 * webm-muxer.js — a small WebM (Matroska) writer for the offline video render.
 *
 * WebCodecs encodes the frames (VP9/VP8) and the audio (Opus) but leaves the
 * container to the page. This writes the minimum a player, ffmpeg and YouTube
 * need, built in memory once the render is finished:
 *
 *   EBML header
 *   Segment
 *     SeekHead   → Info, Tracks, Cues
 *     Info       (1 ms timecodes, duration)
 *     Tracks     (1: video, 2: audio)
 *     Cluster…   (start on a video keyframe, at most ~5 s each; SimpleBlocks)
 *     Cues       (one per cluster, so players can seek)
 *
 * No dependency: the pack ships no bundles (registry review), and the subset
 * of Matroska needed here is a few dozen lines.
 */

const enc = new TextEncoder();

/** Matroska variable-length size. */
function vsize(n) {
    for (let len = 1; len <= 8; len++) {
        if (n < 2 ** (7 * len) - 1) {
            const out = new Uint8Array(len);
            let v = n;
            for (let i = len - 1; i >= 0; i--) { out[i] = v & 0xff; v = Math.floor(v / 256); }
            out[0] |= 1 << (8 - len);
            return out;
        }
    }
    throw new Error("EBML size too large");
}

function idBytes(id) {
    const out = [];
    let v = id;
    while (v > 0) { out.unshift(v & 0xff); v = Math.floor(v / 256); }
    return new Uint8Array(out);
}

function concat(parts) {
    let len = 0;
    for (const p of parts) len += p.length;
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
}

function uint(n, width = 0) {
    let w = width;
    if (!w) { w = 1; while (n >= 2 ** (8 * w) && w < 8) w++; }
    const out = new Uint8Array(w);
    let v = n;
    for (let i = w - 1; i >= 0; i--) { out[i] = v & 0xff; v = Math.floor(v / 256); }
    return out;
}

function float64(x) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, x);
    return b;
}

/** One element: id, size, payload (Uint8Array, string, number or child list). */
function el(id, data) {
    let body;
    if (data instanceof Uint8Array) body = data;
    else if (typeof data === "string") body = enc.encode(data);
    else if (typeof data === "number") body = uint(data);
    else body = concat(data);
    return concat([idBytes(id), vsize(body.length), body]);
}

/** Opus identification header, for the audio track's CodecPrivate. */
export function opusHead(channels, sampleRate, preSkip = 312) {
    const b = new Uint8Array(19);
    b.set(enc.encode("OpusHead"), 0);
    const v = new DataView(b.buffer);
    b[8] = 1; b[9] = channels;
    v.setUint16(10, preSkip, true);
    v.setUint32(12, sampleRate, true);
    v.setInt16(16, 0, true);
    b[18] = 0;
    return b;
}

export class WebMMuxer {
    /**
     * @param {object} o { width, height, videoCodec: "V_VP9"|"V_VP8",
     *                     audio?: { channels, sampleRate, codecPrivate, preSkip } }
     */
    constructor(o) {
        this.o = o;
        this.video = [];     // { t (ms), key, data }
        this.audio = [];
    }

    /** Add an EncodedVideoChunk (timestamps in µs). */
    addVideo(chunk) {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        this.video.push({ t: chunk.timestamp / 1000, key: chunk.type === "key", data });
    }

    /** Add an EncodedAudioChunk. */
    addAudio(chunk) {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        this.audio.push({ t: chunk.timestamp / 1000, key: true, data });
    }

    /** The finished file. */
    finish(durationMs) {
        const o = this.o;
        const header = el(0x1A45DFA3, [
            el(0x4286, 1), el(0x42F7, 1), el(0x42F2, 4), el(0x42F3, 8),
            el(0x4282, "webm"), el(0x4287, 4), el(0x4285, 2),
        ]);
        const info = el(0x1549A966, [
            el(0x2AD7B1, 1000000),                   // TimecodeScale: 1 ms
            el(0x4D80, "Nova Player"), el(0x5741, "Nova Player offline render"),
            el(0x4489, float64(durationMs)),
        ]);
        const tracks = [el(0xAE, [
            el(0xD7, 1), el(0x73C5, 1), el(0x83, 1), el(0x86, o.videoCodec || "V_VP9"),
            el(0xE0, [el(0xB0, o.width), el(0xBA, o.height)]),
        ])];
        if (o.audio) {
            const a = o.audio, preSkip = a.preSkip ?? 312;
            tracks.push(el(0xAE, [
                el(0xD7, 2), el(0x73C5, 2), el(0x83, 2), el(0x86, "A_OPUS"),
                el(0x63A2, a.codecPrivate || opusHead(a.channels, a.sampleRate, preSkip)),
                el(0x56AA, Math.round(preSkip / 48000 * 1e9)),   // CodecDelay (ns)
                el(0x56BB, 80000000),                             // SeekPreRoll 80 ms
                el(0xE1, [el(0xB5, float64(a.sampleRate)), el(0x9F, a.channels)]),
            ]));
        }
        const tracksEl = el(0x1654AE6B, tracks);

        // Interleave by time; a cluster starts on a video keyframe once the
        // current one is ≥ 1 s long, and always before 30 s (16-bit offsets).
        const blocks = [...this.video.map(b => ({ ...b, track: 1 })), ...this.audio.map(b => ({ ...b, track: 2 }))]
            .sort((a, b) => a.t - b.t || a.track - b.track);
        const clusters = [];
        let cur = null;
        for (const b of blocks) {
            const t = Math.max(0, Math.round(b.t));
            const startNew = !cur || t - cur.t > 30000 ||
                             (b.track === 1 && b.key && t - cur.t >= 1000);
            if (startNew) { const tc = el(0xE7, t); cur = { t, parts: [tc], len: tc.length }; clusters.push(cur); }
            const head = new Uint8Array(4);
            head[0] = 0x80 | b.track;                          // track number as a 1-byte vint
            new DataView(head.buffer).setInt16(1, t - cur.t);
            head[3] = b.key ? 0x80 : 0x00;
            // Kept as separate pieces (no copy of the frame data): a long 4K
            // render is hundreds of MB, and the Blob below stitches them.
            const sb = [idBytes(0xA3), vsize(4 + b.data.length), head, b.data];
            for (const x of sb) { cur.parts.push(x); cur.len += x.length; }
        }
        const clusterEls = clusters.map(c => {
            const parts = [idBytes(0x1F43B675), vsize(c.len), ...c.parts];
            let length = 0;
            for (const x of parts) length += x.length;
            return { parts, length };
        });

        // Layout: SeekHead (fixed size) | Info | Tracks | Clusters | Cues.
        // Positions are relative to the start of the Segment's payload.
        const seekEntry = (id, pos) => el(0x4DBB, [el(0x53AB, idBytes(id)), el(0x53AC, uint(pos, 8))]);
        const seekSize = el(0x114D9B74, [seekEntry(0x1549A966, 0), seekEntry(0x1654AE6B, 0), seekEntry(0x1C53BB6B, 0)]).length;
        const infoPos = seekSize, tracksPos = infoPos + info.length;
        let pos = tracksPos + tracksEl.length;
        const cuePoints = [];
        clusterEls.forEach((c, i) => {
            cuePoints.push(el(0xBB, [el(0xB3, clusters[i].t), el(0xB7, [el(0xF7, 1), el(0xF1, pos)])]));
            pos += c.length;
        });
        const cues = el(0x1C53BB6B, cuePoints.length ? cuePoints : [el(0xBB, [el(0xB3, 0), el(0xB7, [el(0xF7, 1), el(0xF1, tracksPos + tracksEl.length)])])]);
        const seek = el(0x114D9B74, [seekEntry(0x1549A966, infoPos), seekEntry(0x1654AE6B, tracksPos), seekEntry(0x1C53BB6B, pos)]);
        let plen = seek.length + info.length + tracksEl.length + cues.length;
        for (const c of clusterEls) plen += c.length;
        const segHead = concat([idBytes(0x18538067), vsize(plen)]);
        const parts = [header, segHead, seek, info, tracksEl];
        for (const c of clusterEls) parts.push(...c.parts);
        parts.push(cues);
        this.video = this.audio = [];
        return new Blob(parts, { type: "video/webm" });
    }
}
