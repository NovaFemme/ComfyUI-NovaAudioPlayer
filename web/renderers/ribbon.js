/**
 * ribbon.js — a 3D dotted wave: a ribbon of dotted strands that swing out of
 * a centre line and back, twisting in depth, coloured left to right.
 *
 * PURELY DECORATIVE. Nothing here is a measurement and nothing should be read
 * as one. It uses the spectrum and the level only to decide how things move.
 *
 * The shape
 * ---------
 * One wave runs across the view: a travelling sine (Wave cycles, Wave speed)
 * whose height at each point follows the music there. The ribbon is that wave
 * and a set of smaller copies of it (the strands, from the centre line out to
 * the full wave), so between crossings it fans out into a surface and at each
 * crossing it pinches back to the line — the look of a ribbon seen in 3D.
 * The surface is then turned in space: Twist rotates it about the long axis
 * (more toward one end than the other, so it corkscrews), Tilt leans the
 * whole thing toward you, and 3D depth adds perspective and a sideways lean,
 * which is what spreads the strands apart where the ribbon turns.
 *
 * How the audio drives it
 * -----------------------
 * - The width is split into log-spaced bands, bass on the left and highs on
 *   the right (or bass in the middle with Layout = Mirror). Each band's
 *   level sets the wave's height there, smoothed across neighbours so the
 *   wave stays a wave.
 * - Fast attack, slower release (Release); Even out mixes in each band judged
 *   against its own recent range, so quiet parts of the spectrum still move.
 * - Beat pulse swells the whole wave with the overall level.
 * - Dots grow a little where the music is loud.
 *
 * Both traps from _template.js are handled: the spectrum comes from the
 * unclamped float path when present (sig.freqDb), else bytes via byteToNorm,
 * and every motion is an accumulated phase driven by gfx.now.
 *
 * Cost: strands × (width / dot spacing) dots, batched into a few dozen fills
 * by colour and brightness. At the defaults on a 900 px view, about 2 300
 * dots a frame.
 */

import { byteToNorm, clipped, drawPlaceholder, smoothingAlpha } from "../core/gfx.js";
import { mix, toCss } from "../core/color.js";

const ROLES = ["ribbon.left", "ribbon.mid", "ribbon.right"];
const BANDS = 64;
const F_LO = 40;
const F_HI = 16000;
const DB_FLOOR = -105;
const DB_CEIL = -30;
const REL_FLOOR = -140;
const COLOR_STEPS = 28;     // colour buckets across the width
const ALPHA_STEPS = 6;      // brightness buckets, inner strands to outer
const MAX_DOTS = 40000;
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

/** Band → analyser bin ranges, rebuilt when the bin layout changes. */
function buildBands(store, binCount, sampleRate) {
    const key = `${binCount}|${sampleRate}`;
    if (store.bandKey === key) return store.bands;
    const nyq = sampleRate / 2, hz = nyq / binCount;
    const fHi = Math.min(F_HI, nyq * 0.95);
    const bands = [];
    for (let k = 0; k < BANDS; k++) {
        const fA = F_LO * Math.pow(fHi / F_LO, k / BANDS);
        const fB = F_LO * Math.pow(fHi / F_LO, (k + 1) / BANDS);
        const b0 = Math.max(1, Math.floor(fA / hz));
        const b1 = Math.max(b0 + 1, Math.min(binCount, Math.ceil(fB / hz)));
        bands.push({ b0, b1, t: k / (BANDS - 1) });
    }
    store.bandKey = key;
    store.bands = bands;
    store.energy = new Float32Array(BANDS);
    store.hi = new Float32Array(BANDS).fill(0.3);
    store.lo = new Float32Array(BANDS);
    store.smooth = new Float32Array(BANDS);
    return bands;
}

/** CSS for every colour step: left → mid → right. Keyed on palette.revision. */
function rampCss(store, palette) {
    const key = palette.revision;
    if (store.cssKey === key && store.css) return store.css;
    const space = palette.mixSpace;
    const [a, b, c] = ROLES.map(r => palette.get(r));
    store.css = Array.from({ length: COLOR_STEPS }, (_, i) => {
        const t = i / (COLOR_STEPS - 1);
        return toCss(t < 0.5 ? mix(a, b, t * 2, space) : mix(b, c, (t - 0.5) * 2, space));
    });
    store.cssKey = key;
    return store.css;
}

export default {
    id: "ribbon",
    label: "RIBBON",

    // Decorative: recorded sequences and a background image, like Halo.
    sequences: true,
    backdrop: true,

    needs: { freq: true, freqDb: true, time: false, peaks: false },

    params: {
        // -- signal
        gain:       { group: "Signal", type: "range", min: 0.2, max: 3,    step: 0.05, default: 1.2,  label: "Intensity" },
        floor:      { group: "Signal", type: "range", min: 0,   max: 0.7,  step: 0.01, default: 0.25, label: "Noise floor" },
        highBoost:  { group: "Signal", type: "range", min: 0,   max: 4,    step: 0.1,  default: 1.2,  label: "High boost" },
        balance:    { group: "Signal", type: "range", min: 0,   max: 1,    step: 0.05, default: 0.65, label: "Even out" },
        release:    { group: "Signal", type: "range", min: 0.5, max: 0.97, step: 0.01, default: 0.85, label: "Release" },
        layout:     { group: "Signal", type: "select", default: "spread", label: "Layout",
                      options: [{ value: "spread", label: "Bass → highs" },
                                { value: "mirror", label: "Mirrored" }] },
        // -- the wave
        waves:      { group: "Wave", type: "range", min: 1,   max: 12,   step: 0.5,  default: 5,    label: "Wave cycles" },
        speed:      { group: "Wave", type: "range", min: -2,  max: 2,    step: 0.05, default: 0.35, label: "Wave speed (cycles/s)" },
        height:     { group: "Wave", type: "range", min: 0.1, max: 1,    step: 0.01, default: 0.8,  label: "Wave height" },
        idle:       { group: "Wave", type: "range", min: 0,   max: 0.6,  step: 0.01, default: 0.3,  label: "Resting motion" },
        smoothing:  { group: "Wave", type: "range", min: 0,   max: 1,    step: 0.05, default: 0.6,  label: "Smoothness" },
        taper:      { group: "Wave", type: "range", min: 0,   max: 1,    step: 0.05, default: 0.35, label: "Fade at the ends" },
        pulse:      { group: "Wave", type: "range", min: 0,   max: 0.6,  step: 0.01, default: 0.15, label: "Beat pulse" },
        // -- the ribbon
        strands:    { group: "Dots", type: "range", min: 2,   max: 40,   step: 1,    default: 16,   label: "Strands" },
        sweep:      { group: "Dots", type: "range", min: 0,   max: 1,    step: 0.05, default: 0.5,  label: "Sweep" },
        spacing:    { group: "Dots", type: "range", min: 3,   max: 20,   step: 1,    default: 5,    label: "Dot spacing (px)" },
        dotSize:    { group: "Dots", type: "range", min: 0.4, max: 5,    step: 0.1,  default: 1.6,  label: "Dot size" },
        innerFade:  { group: "Dots", type: "range", min: 0,   max: 1,    step: 0.05, default: 0.6,  label: "Inner strands fade" },
        glow:       { group: "Dots", type: "range", min: 0,   max: 1,    step: 0.05, default: 0.35, label: "Glow" },
        // -- 3D
        depth:      { group: "3D", type: "range", min: 0,   max: 1,    step: 0.05, default: 0.6,  label: "3D depth" },
        twist:      { group: "3D", type: "range", min: -2,  max: 2,    step: 0.05, default: 0.7,  label: "Twist (turns)" },
        twistSpeed: { group: "3D", type: "range", min: -0.5, max: 0.5, step: 0.01, default: 0.04, label: "Twist speed (rev/s)" },
        tilt:       { group: "3D", type: "range", min: -80, max: 80,   step: 1,    default: 26,   label: "Tilt (°)" },
    },

    roles: ["text.dim", "ribbon.bg", ...ROLES],
    ramps: [],

    minSize: { w: 80, h: 40 },

    resize(gfx) {
        gfx.store.css = null;
    },

    frame(gfx, rect, sig) {
        const { ctx, palette, params: p, store } = gfx;

        if (!sig.ready || !sig.hasData || !sig.freq) {
            drawPlaceholder(ctx, rect, ["PLAY TO ACTIVATE", "PLAY ▶"], palette.get("text.dim"));
            return;
        }

        // ---- clock ------------------------------------------------------
        const now = gfx.now || 0;
        let dt = store.lastNow === undefined ? 0 : (now - store.lastNow) / 1000;
        store.lastNow = now;
        if (!(dt > 0) || dt > 0.5) dt = 0;
        const moving = sig.playing !== false;
        if (moving) {
            store.phase = ((store.phase ?? 0) + dt * (p.speed ?? 0.35) * TAU) % TAU;
            store.twistPh = ((store.twistPh ?? 0) + dt * (p.twistSpeed ?? 0.04) * TAU) % TAU;
        }

        // ---- signal -----------------------------------------------------
        const bins = sig.binCount || sig.freq.length;
        const bands = buildBands(store, bins, sig.sampleRate || 48000);
        const freq = sig.freq;
        const fdb = sig.freqDb && sig.freqDb.length === freq.length ? sig.freqDb : null;
        const gain = p.gain ?? 1.2, floor = p.floor ?? 0.25, boost = p.highBoost ?? 1.2;
        const balance = p.balance ?? 0.5;
        const aUp = smoothingAlpha(0.35, dt), aDn = smoothingAlpha(p.release ?? 0.85, dt);
        const hiDecay = dt > 0 ? Math.pow(0.5, dt / 3) : 1;
        const loRise = dt > 0 ? 1 - Math.pow(0.5, dt / 4) : 0;
        const { energy, hi, lo, smooth } = store;
        for (let k = 0; k < BANDS; k++) {
            const s = bands[k];
            let raw, deep;
            if (fdb) {
                let m = -Infinity;
                for (let b = s.b0; b < s.b1; b++) if (fdb[b] > m) m = fdb[b];
                if (!(m > REL_FLOOR)) m = REL_FLOOR;
                raw = m <= DB_FLOOR ? 0 : (Math.min(m, DB_CEIL) - DB_FLOOR) / (DB_CEIL - DB_FLOOR);
                deep = (Math.min(m, DB_CEIL) - REL_FLOOR) / (DB_CEIL - REL_FLOOR);
            } else {
                let m = 0;
                for (let b = s.b0; b < s.b1; b++) if (freq[b] > m) m = freq[b];
                raw = deep = byteToNorm(m);
            }
            let abs = (raw - floor) / (1 - floor);
            abs = abs <= 0 ? 0 : Math.min(1, Math.pow(abs * gain * (1 + boost * s.t), 0.75));
            lo[k] = deep < lo[k] ? deep : lo[k] + (deep - lo[k]) * loRise;
            hi[k] = Math.max(deep, hi[k] * hiDecay, lo[k] + 0.12);
            const rel = Math.min(1, ((deep - lo[k]) / (hi[k] - lo[k])) * gain * (1 + 0.5 * boost * s.t));
            const v = (1 - balance) * abs + balance * rel;
            energy[k] += (v - energy[k]) * (v > energy[k] ? aUp : aDn);
        }
        // Across neighbours, so the wave's height changes along it smoothly.
        const sm = p.smoothing ?? 0.6;
        const passes = Math.round(sm * 6);
        smooth.set(energy);
        for (let pass = 0; pass < passes; pass++) {
            let prev = smooth[0];
            for (let k = 0; k < BANDS; k++) {
                const cur = smooth[k], next = k + 1 < BANDS ? smooth[k + 1] : cur;
                smooth[k] = 0.25 * prev + 0.5 * cur + 0.25 * next;
                prev = cur;
            }
        }
        const level = Math.max(sig.levelL ?? 0, sig.levelR ?? 0);
        const lv = store.level ?? 0;
        store.level = lv + (level - lv) * (level > lv ? smoothingAlpha(0.4, dt) : smoothingAlpha(0.9, dt));

        // ---- geometry ---------------------------------------------------
        const spacing = Math.max(2, p.spacing ?? 7);
        const cols = Math.max(8, Math.floor(rect.w / spacing));
        const strands = Math.max(2, Math.round(p.strands ?? 18));
        if (cols * strands > MAX_DOTS) return;
        const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
        // Height follows the view, but not beyond 0.4 × its width: in a tall
        // node the wave would otherwise turn into spikes.
        const amp = Math.min(rect.h, rect.w * 0.4) * 0.5 * (p.height ?? 0.8) * (1 + (p.pulse ?? 0.15) * Math.min(1.5, store.level * 2));
        const waves = p.waves ?? 5, idle = p.idle ?? 0.18, taper = p.taper ?? 0.6;
        const mirror = p.layout === "mirror";
        const depth = p.depth ?? 0.6, twist = (p.twist ?? 0.35) * TAU;
        const tilt = (p.tilt ?? 18) * DEG, ct = Math.cos(tilt), st = Math.sin(tilt);
        const focal = Math.max(rect.w, rect.h) * 1.4;
        const dotR = p.dotSize ?? 1.6;
        const innerFade = p.innerFade ?? 0.6;
        const glow = p.glow ?? 0.35;
        const phase = store.phase ?? 0, tph = store.twistPh ?? 0;
        // Sweep: each strand trails the outer wave by a fraction of a cycle,
        // so the strands are separate curves fanning out of the centre line —
        // the swept-surface look — rather than dots stacked in columns.
        const sweep = (p.sweep ?? 0.5) * Math.PI * 0.5;

        // Per column: the wave's signed height and its colour step.
        const W = store.colW && store.colW.length === cols ? store.colW : (store.colW = new Float32Array(cols));
        const E = store.colE && store.colE.length === cols ? store.colE : (store.colE = new Float32Array(cols));
        for (let i = 0; i < cols; i++) {
            const u = cols > 1 ? i / (cols - 1) : 0.5;
            const t = mirror ? Math.abs(u - 0.5) * 2 : u;
            const f = t * (BANDS - 1), k0 = Math.floor(f), k1 = Math.min(BANDS - 1, k0 + 1);
            const e = smooth[k0] + (smooth[k1] - smooth[k0]) * (f - k0);
            // Edges calm down: sin(πu)^(taper·2) is 1 in the middle, 0 at the ends.
            const env = taper > 0 ? Math.pow(Math.sin(Math.PI * u), taper * 2) : 1;
            E[i] = e;
            W[i] = amp * env * (idle + (1 - idle) * e);            // the wave's reach here
        }

        // ---- draw -------------------------------------------------------
        const css = rampCss(store, palette);
        // Bucket the dots by (colour, brightness) so each bucket is one fill.
        const NB = COLOR_STEPS * ALPHA_STEPS;
        if (!store.buckets || store.buckets.length !== NB) store.buckets = Array.from({ length: NB }, () => []);
        const buckets = store.buckets;
        for (const bk of buckets) bk.length = 0;

        for (let j = 0; j < strands; j++) {
            const v = strands > 1 ? j / (strands - 1) : 1;          // 0 = centre line, 1 = the wave
            const bright = (1 - innerFade) + innerFade * Math.pow(v, 0.8);
            const aStep = Math.min(ALPHA_STEPS - 1, Math.round(bright * (ALPHA_STEPS - 1)));
            const lag = (1 - v) * sweep;
            for (let i = 0; i < cols; i++) {
                const u = cols > 1 ? i / (cols - 1) : 0.5;
                const h = v * W[i] * Math.sin(TAU * waves * u - phase - lag);
                // The strand's point in 3D: along x, out to h in a plane that
                // turns with u (twist), then the whole ribbon tilted toward you.
                const a = tph + twist * (u - 0.5);
                const y0 = h * Math.cos(a), z0 = h * Math.sin(a) * depth;
                const y = y0 * ct - z0 * st;
                const z = y0 * st + z0 * ct;
                const s = focal / (focal + z * depth * 1.5);
                const x = cx + (rect.x + u * rect.w - cx) * s + z * 0.55 * depth;
                const sy = cy - y * s;
                const r = dotR * s * (0.75 + 0.5 * E[i]) * (0.6 + 0.4 * v);
                const cStep = Math.min(COLOR_STEPS - 1, Math.round(u * (COLOR_STEPS - 1)));
                buckets[cStep * ALPHA_STEPS + aStep].push(x, sy, r);
            }
        }

        clipped(ctx, rect, () => {
            if (!gfx.backdrop) {
                ctx.fillStyle = palette.get("ribbon.bg");
                ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
            }
            const drawPass = (scale, alphaK) => {
                for (let c = 0; c < COLOR_STEPS; c++) {
                    ctx.fillStyle = css[c];
                    for (let a = 0; a < ALPHA_STEPS; a++) {
                        const pts = buckets[c * ALPHA_STEPS + a];
                        if (!pts.length) continue;
                        ctx.globalAlpha = alphaK * (0.15 + 0.85 * (a / (ALPHA_STEPS - 1)));
                        ctx.beginPath();
                        for (let q = 0; q < pts.length; q += 3) {
                            const r = pts[q + 2] * scale;
                            if (r < 1.1) ctx.rect(pts[q] - r, pts[q + 1] - r, r * 2, r * 2);
                            else { ctx.moveTo(pts[q] + r, pts[q + 1]); ctx.arc(pts[q], pts[q + 1], r, 0, TAU); }
                        }
                        ctx.fill();
                    }
                }
            };
            if (glow > 0) {
                ctx.globalCompositeOperation = "lighter";
                drawPass(3.2, 0.12 * glow);
                ctx.globalCompositeOperation = "source-over";
            }
            drawPass(1, 1);
            ctx.globalAlpha = 1;
        });
    },

    hit() {
        return null;
    },

    dispose(gfx) {
        const s = gfx.store;
        s.bands = s.energy = s.hi = s.lo = s.smooth = s.colW = s.colE = s.buckets = s.css = null;
        s.bandKey = s.cssKey = undefined;
        s.lastNow = undefined;
    },
};
