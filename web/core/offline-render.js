/**
 * offline-render.js — "Render faster than real time": the whole song turned
 * into a video without playing it, frame by frame, with no dropped frames.
 *
 * HOW
 *
 * 1. The song is fetched and decoded (48 kHz), once.
 * 2. An OfflineAudioContext runs the same analyser graph the live player uses
 *    (same FFT size and smoothing), and is suspended at the time of every
 *    video frame. At each stop the analysers are read through the player's
 *    own AudioEngine.update() (an "offline" engine with no <audio> element),
 *    so every visualiser sees exactly the signal it would see live.
 * 3. The frame is drawn by the host at that exact time (a virtual clock, so
 *    motion is identical at any speed), and handed to a WebCodecs
 *    VideoEncoder (VP9, or VP8 where VP9 is unavailable).
 * 4. The audio is encoded with an AudioEncoder (Opus), the optional fade
 *    applied to the samples, and everything is written into a WebM file by
 *    core/webm-muxer.js.
 *
 * How fast depends on the view and the machine: usually several times real
 * time at 1080p; a heavy view at 4K may be slower than real time, but never
 * drops a frame.
 */

import { AudioEngine } from "./audio-engine.js";
import { WebMMuxer } from "./webm-muxer.js";

export function offlineSupported() {
    return typeof VideoEncoder !== "undefined" && typeof AudioEncoder !== "undefined" &&
           typeof VideoFrame !== "undefined" && typeof AudioData !== "undefined" &&
           typeof OfflineAudioContext !== "undefined";
}

const SR = 48000;            // Opus' native rate; the decode resamples to it

/** VP9 level for the frame size (8-bit, profile 0). */
function vp9Codec(w, h, fps) {
    const px = w * h * fps;
    const level = px > 2560 * 1440 * 60 ? "51" : px > 1920 * 1080 * 60 ? "50" : px > 1280 * 720 * 60 ? "41" : "40";
    return `vp09.00.${level}.08`;
}

async function pickVideoConfig(w, h, fps, bitrate) {
    const base = { width: w, height: h, framerate: fps, bitrate, bitrateMode: "variable", latencyMode: "quality" };
    for (const [codec, muxCodec] of [[vp9Codec(w, h, fps), "V_VP9"], ["vp09.00.51.08", "V_VP9"], ["vp8", "V_VP8"]]) {
        try {
            const s = await VideoEncoder.isConfigSupported({ ...base, codec });
            if (s.supported) return { config: { ...base, codec }, muxCodec };
        } catch { /* try the next */ }
    }
    return null;
}

/**
 * @param {object} o
 *   audioUrl, fps, width, height, mbps,
 *   fftSize, smoothing, analyserFps, wantFloatFreq, stereo,
 *   fade(t, dur) → 0..1 (audio gain at song time t; optional),
 *   draw(ctx, sig, t, frameIndex, dur) → Promise|void  (draws the frame into ctx),
 *   onProgress(done, total), signal (AbortSignal)
 * @returns {Promise<Blob>} the WebM file
 */
export async function renderOffline(o) {
    if (!offlineSupported()) throw new Error("This browser has no WebCodecs (VideoEncoder / AudioEncoder)");
    const check = () => { if (o.signal?.aborted) throw new DOMException("Render cancelled", "AbortError"); };

    // -- the song ------------------------------------------------------------
    const resp = await fetch(o.audioUrl, { signal: o.signal });
    if (!resp.ok) throw new Error(`Could not load the song (HTTP ${resp.status})`);
    const raw = await resp.arrayBuffer();
    check();
    const decodeCtx = new OfflineAudioContext(2, 1, SR);
    const buffer = await decodeCtx.decodeAudioData(raw);
    const dur = buffer.duration;
    const channels = Math.min(2, buffer.numberOfChannels);
    const total = Math.max(1, Math.ceil(dur * o.fps - 1e-6));

    // -- encoders --------------------------------------------------------------
    const bitrate = Math.round((o.mbps || 12) * 1e6);
    const vcfg = await pickVideoConfig(o.width, o.height, o.fps, bitrate);
    if (!vcfg) throw new Error("No VP9 or VP8 encoder in this browser");
    let failed = null;
    const muxer = new WebMMuxer({ width: o.width, height: o.height, videoCodec: vcfg.muxCodec,
                                  audio: { channels, sampleRate: SR } });
    const venc = new VideoEncoder({ output: c => muxer.addVideo(c), error: e => { failed = e; } });
    venc.configure(vcfg.config);
    const aenc = new AudioEncoder({
        output: (c, meta) => {
            if (meta?.decoderConfig?.description && !muxer.o.audio.codecPrivate) {
                const d = meta.decoderConfig.description;
                muxer.o.audio.codecPrivate = new Uint8Array(d instanceof ArrayBuffer ? d : d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
            }
            muxer.addAudio(c);
        },
        error: e => { failed = e; },
    });
    aenc.configure({ codec: "opus", sampleRate: SR, numberOfChannels: channels, bitrate: 192000 });

    // -- audio: encode it all first (fast), the fade applied to the samples ----
    {
        const CH = 4800;                                   // 100 ms per AudioData
        const data = [];
        for (let c = 0; c < channels; c++) data.push(buffer.getChannelData(c));
        for (let i = 0; i < buffer.length; i += CH) {
            const n = Math.min(CH, buffer.length - i);
            const planar = new Float32Array(n * channels);
            for (let c = 0; c < channels; c++) {
                const src = data[c];
                for (let k = 0; k < n; k++) {
                    const g = o.fade ? o.fade((i + k) / SR, dur) : 1;
                    planar[c * n + k] = src[i + k] * g;
                }
            }
            aenc.encode(new AudioData({ format: "f32-planar", sampleRate: SR, numberOfFrames: n,
                                        numberOfChannels: channels, timestamp: Math.round(i / SR * 1e6), data: planar }));
            if (aenc.encodeQueueSize > 32) await new Promise(r => setTimeout(r, 0));
        }
        await aenc.flush();
        aenc.close();
    }
    check();

    // -- the analyser graph, run offline --------------------------------------
    const ctx = new OfflineAudioContext(2, buffer.length, SR);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const analyserL = ctx.createAnalyser(), analyserR = ctx.createAnalyser();
    for (const a of [analyserL, analyserR]) { a.fftSize = o.fftSize || 4096; a.smoothingTimeConstant = o.smoothing ?? 0.6; }
    const sink = ctx.createGain();
    sink.gain.value = 0;                                   // keeps the analysers pulled, renders silence
    if (buffer.numberOfChannels > 1) {
        const split = ctx.createChannelSplitter(2);
        source.connect(split);
        split.connect(analyserL, 0);
        split.connect(analyserR, 1);
    } else {
        source.connect(analyserL);
        source.connect(analyserR);
    }
    analyserL.connect(sink);
    analyserR.connect(sink);
    sink.connect(ctx.destination);

    const engine = AudioEngine.offline(analyserL, analyserR, {
        duration: dur, analyserFps: o.analyserFps || 30, wantFloatFreq: !!o.wantFloatFreq, stereo: o.stereo !== false,
    });

    const canvas = document.createElement("canvas");
    canvas.width = o.width; canvas.height = o.height;
    const g2d = canvas.getContext("2d", { alpha: false });

    // A suspend at every frame time (quantised to the 128-sample render
    // quantum; two frames never share one at ≤ 120 fps).
    const quantum = 128 / SR;
    let done = 0;
    let chain = Promise.resolve();
    const frameAt = async (i) => {
        check();
        if (failed) throw failed;
        const t = i / o.fps;
        engine.el.currentTime = t;
        const sig = engine.update(t * 1000);
        await o.draw(g2d, sig, t, i, dur);
        const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / o.fps), duration: Math.round(1e6 / o.fps) });
        venc.encode(frame, { keyFrame: i % Math.max(1, Math.round(o.fps * 2)) === 0 });
        frame.close();
        while (venc.encodeQueueSize > 6) await new Promise(r => setTimeout(r, 2));
        done = i + 1;
        o.onProgress?.(done, total);
    };
    const suspends = [];
    for (let i = 0; i < total; i++) {
        const st = Math.max(quantum, Math.round((i / o.fps) / quantum) * quantum);
        if (st >= dur) break;
        suspends.push(i);
        ctx.suspend(st).then(() => {
            chain = chain.then(() => frameAt(i)).then(() => ctx.resume(), err => { failed = failed || err; ctx.resume(); });
        });
    }
    source.start(0);
    await ctx.startRendering();
    await chain;
    // Frames past the last suspend (the final fraction of a quantum).
    for (let i = suspends.length; i < total; i++) await frameAt(i);
    if (failed) throw failed;
    check();
    await venc.flush();
    venc.close();
    return muxer.finish(dur * 1000);
}
