# Nova Audio Player — technical reference

Architecture, contracts and the traps worth knowing before you change anything.
For the user-facing tour see [the README](../README.md); for the reasoning
behind individual decisions see [the design notes](design/).

---

## Contents

- [What lives where](#what-lives-where)
- [Adding a view mode](#adding-a-view-mode)
- [Reading the analyser data](#reading-the-analyser-data) ← **read this before writing a renderer**
- [The renderer contract](#the-renderer-contract)
- [Colours](#colours)
- [Bars](#bars)
- [Text scale](#text-scale)
- [The settings drawer](#the-settings-drawer)
- [Whole-file measurement](#whole-file-measurement)
  - [Two RMS conventions](#two-rms-conventions)
  - [The panel_info output](#the-panel_info-output)
- [Recorded sequences](#recorded-sequences)
- [Background images](#background-images)
- [Where settings are stored](#where-settings-are-stored)
- [HTTP endpoints](#http-endpoints)
- [Local development and tests](#local-development-and-tests)
- [Known traps](#known-traps)

---

## What lives where

```
__init__.py              node mappings; WEB_DIRECTORY = "./web"  (declared once)
config/
  color_config.json      named themes -> colour role tokens
  system_config.json     engine defaults, UI defaults, renderer parameters
nova_player/
  node.py                the node: render audio, compute peaks/LUFS/bench, emit a payload
  audio_io.py            save_wav, compute_lufs, build_peaks, compute_bench  (pure DSP)
  peaks_cache.py         in-memory cache + .peaks.json sidecar
  config_manager.py      loads/validates/persists the JSON above
  routes.py              every HTTP endpoint
  defaults.py            built-in defaults; the bottom of the resolution stack
web/
  index.js               extension registration — hooks only
  core/
    color.js             parse / mix / resolve. The whole colour surface.
    config.js            one shared config client for every node on the page
    state.js             the serialised widget value (deltas only)
    layout.js            all geometry, as one pure function
    audio-engine.js      audio element, Web Audio graph, per-frame signal bag
    gfx.js               drawing primitives + the gfx object renderers receive
    host.js              DOM canvas, RAF loop, pointer input, per-node state
    sequences.js         recorded sequences: file API, validation, recorder, player
    backdrop.js          background image behind decorative views: params, loader, effects
  renderers/
    registry.js          the single list everything else is derived from
    _template.js         copy this to add a view mode (not imported)
    waveform.js  spectrum.js  analyzer.js  spectrogram.js  combined.js
    peak_rms.js  lr_correlation.js  freq_percentages.js  combined_suite.js
    fft_analyzer.js  rta_analyzer.js  projected_guidance.js  halo.js  ribbon.js
    _template_decorative.js   copy this for a decorative view (recorded sequences)
  ui/
    chrome.js            transport, meter, scrub, pills, hover glow, hit testing
    bench-panel.js       the whole-file statistics strip
    settings-panel.js    the HTML settings drawer, generated from schemas
    download-menu.js     the format picker
dev/
  devserver.py           run the whole UI without ComfyUI
  harness.html           synthetic-signal test page
  harness-zoom.html      the same page inside a CSS transform
  lint-templates.mjs     catches backticks inside template-literal CSS
  tests/                 the test suite — see its own README
docs/
  TECHNICAL.md           this file
  design/                ten design notes
```

The architectural rule: **`registry.js` is the only place that knows renderers
exist.** Mode cycle order, pill label, pill width, minimum node size, hit zones
and settings-panel sections are all derived from it.

---

## Adding a view mode

1. Copy `web/renderers/_template.js` to `web/renderers/my_view.js`.
2. Add two lines to `web/renderers/registry.js` — the import and the array entry.
3. Add a `mode.my_view` colour role to `nova_player/defaults.py` for the pill.

That is the whole procedure. The pill label, its measured width, the cycle
position, the minimum node size and its own settings-panel section all appear
with no further edit.

For a **decorative** view (made to be watched, not read), copy
`_template_decorative.js` instead. It is the same contract plus
`sequences: true`, which adds [recorded sequences](#recorded-sequences) with no
code of your own. Read its header before choosing param keys: your `params` are
the sequence file format. Add `backdrop: true` as well for an optional
[background image](#background-images) behind the view.

Any colour role your renderer declares must exist in `defaults.py`, or
`palette.get()` returns **magenta** and warns — by design, so a missing role is
loud rather than silent.

---

## Reading the analyser data

**This is the single most common way to write a renderer that looks alive while
showing nothing.** Four of the seven community-added renderers hit it.

`sig.freq` is `AnalyserNode.getByteFrequencyData()` — a `Uint8Array` of values
**0–255**. It is not decibels and not a linear magnitude. The analyser has
already mapped `[minDecibels, maxDecibels]` (−100 … −30 by default) onto that
byte range.

Treating a byte as decibels fails *quietly*: `20 * Math.log10(byte)` yields
0…48, above every sensible ceiling, so the display pins to full scale and looks
busy instead of looking broken.

Use the helpers in `gfx.js`:

```js
import { byteToDb, byteToNorm, dbToNorm } from "../core/gfx.js";

byteToDb(v)                 // byte -> dB, matching the analyser's own mapping
byteToNorm(v)               // byte -> 0..1, when you want a magnitude
dbToNorm(db, floor, ceil)   // dB -> 0..1 across an explicit window, clamped
```

For band energy, sum `v * v`, not `v`. Amplitude sums do not add up to
meaningful shares.

### When bytes are not enough

The byte path **clamps**: every bin below −100 dBFS reads exactly 0. On a
produced track at around −18 LUFS, a 4096-point FFT spreads energy so thinly
that most bins above the low mids fall under that floor — measured, only 192 of
2048 bins survived.

If your renderer computes a weighted average over the spectrum (a centroid, a
flatness, a flux), that clamping will dominate your answer. Declare
`needs: { freqDb: true }` and read `sig.freqDb`, a `Float32Array` of true
per-bin dBFS with no clamp. The engine only fills it when a renderer asks, since
it is a second full FFT read per tick.

Measured difference on a ±6 dB shelf at 4 kHz: byte weighting responded with 18%
of centre, magnitude-from-float with 71%.

### Animation must be time-based

Any renderer that moves must derive motion from `gfx.now` (the frame's wall-clock
timestamp), never from "one step per frame". Otherwise it runs at a different
speed on a 144 Hz monitor than a 60 Hz one.

For exponential smoothing use `smoothingAlpha(factor, dt)`, which makes the same
setting behave identically at any frame rate.

---

## The renderer contract

```js
export default {
    id: "my_view",
    label: "MY VIEW",

    // The engine wires up only what you ask for.
    needs: { freq: true, freqDb: false, time: false, peaks: false },

    // This schema generates the settings panel. No panel code required.
    params: {
        gain: { type: "range", min: 0.5, max: 4, step: 0.1, default: 1, label: "Gain" },
        show: { type: "toggle", default: true, label: "Show labels" },
        mode: { type: "select", default: "a", label: "Mode",
                options: [{ value: "a", label: "Option A" }, { value: "b", label: "Option B" }] },
    },

    // Every colour you use, by role name. Must exist in defaults.py.
    roles: ["text.dim", "grid.line"],
    ramps: [],

    minSize: { w: 120, h: 60 },

    resize(gfx) { /* invalidate cached buffers */ },
    frame(gfx, rect, sig) { /* draw */ },
    hit(pt, rect, gfx) { return null; },   // or { action: "seek", fraction }
    dispose(gfx) { /* release buffers */ },
};
```

`gfx` carries exactly what a renderer is allowed to touch: `ctx`, `palette`,
`params`, a private `store` for buffers, `peaks`, `stereo`, `layout`, `phase`,
`dpr` and `now`. Anything not on that object is, by design, not a renderer's
business.

`store` persists across frames and is per-instance — which is why two player
nodes on one page no longer fight over shared state.

---

## Colours

**Colours are roles, not literals.** A renderer never contains a hex string; it
asks the resolved token table for a role name. That indirection is what makes the
settings panel possible.

```js
palette.get("wave.left")            // resolved colour string
palette.alpha("guidance.over", 1)   // same role, alpha replaced
palette.fade("grid.line", 0.5)      // same role, alpha scaled
palette.steps("a", "b", 101)        // gradient steps
palette.ramp("spectrogram.heat")    // a named ramp
```

Resolution order: **built-in defaults → `config/*.json` → active theme → per-node
overrides.**

All of `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()` and `rgba()` are
supported end to end, alpha included. Eight-digit hex works everywhere — that was
the first bug the refactor fixed.

`appearance.color_mixing` selects `"srgb"` (default) or `"linear"` for ramp
interpolation. sRGB is the default deliberately: the spectrogram's heat ramp was
hand-tuned against byte interpolation, and "correcting" the maths changes an
authored design. An individual ramp can pin its own space.

---

## Bars

Every bar goes through one helper so a renderer added later inherits the
treatment for free:

```js
import { drawBar } from "../core/gfx.js";

drawBar(ctx, x, y, w, h, palette.get("band.bass"), { vertical: true });
```

The relief — a highlight and a shade making the bar read as a lit cylinder — is
**derived from the bar's own colour**, so it works with any theme and any colour
a user picks. Alpha is preserved. The gradient runs across the bar's short axis,
so pass `vertical` when the automatic guess (based on aspect) would be wrong.

Radius is proportional and capped, and disabled below 3 px. Gradients are cached
per colour and span. `appearance.bar_relief` (0–1) scales the effect; at 0 the
helper returns the plain colour and builds no gradient at all.

[Full notes →](design/10-bar-styling.md)

---

## Text scale

`appearance.text_scale` multiplies every font size the node draws. It is applied
by intercepting assignment to `ctx.font` on the host's canvas, so **a renderer
you write later is scaled without knowing the feature exists**.

Scaling glyphs alone makes them collide with the rows above and below, so if your
renderer lays out rows, derive their heights from `textScale()` or `scaled(px)`:

```js
import { scaled, textScale } from "../core/gfx.js";

const S = textScale();
const rowH = Math.round(12 * S);
```

---

## The settings drawer

Generated from theme roles and renderer param schemas. Three methods with a
distinction worth keeping straight:

| call | does | safe while editing? |
| --- | --- | --- |
| `build()` | recreates the DOM | no — closes the open section |
| `refresh()` | rebuilds only if the active renderer changed, else syncs | only outside an edit |
| `sync()` | writes values into existing controls, skipping `document.activeElement` | yes |

Edits call `sync()`, coalesced to one animation frame. Calling `build()` during
an edit is what made the panel close its own section mid-colour-pick.

The drawer stops above the transport row so the gear that opened it stays
clickable and playback stays operable while adjusting colours.

**Scope.** `state.colorScope` is `"node"` or `"theme"`. Every edit lands on
`state.overrides` first — that is what makes the display respond mid-drag — and
the scope decides whether it is then written to disk. Node overrides survive a
theme switch; "Reset node" is the explicit way to clear them.

---

## Whole-file measurement

## Two band-share readings

The FREQ % view and the bench strip both report BASS / MID / PRES / HF and they
will not agree exactly. Three reasons, none of them a bug:

- **Window.** The bench strip is the whole file. The FREQ % view is the
  analyser's current frame — roughly 85 ms — and says so in its footer. On a
  track whose arrangement changes, these are answering different questions.
- **Smoothing.** `smoothing_time_constant` 0.6 makes the browser spectrum an
  EMA across frames; the Welch average in `_band_energy` is not.
- **Overlap.** The analyser reads 4096 samples per poll while about 1600 are
  new at 30 fps, so recent samples are weighted roughly 2.6x.

**Expect agreement within about 3 percentage points per band on steady
material.** A larger gap is worth investigating; an exact match is not
achievable and chasing one will produce a worse measurement, not a better one.

What they must NOT differ on is the domain or the edges. Both sum **power** —
`10^(dB/10)` in the renderer, `|FFT|^2` in Python — and both use
`BAND_EDGES_HZ = (20, 250, 2000, 6000, inf)`, asserted identical across all
three definitions by `dev/tests/test_bench.py`. The renderer once summed
`(byte/255)^2` from `getByteFrequencyData`, which squares a decibel scale: with
1536 bins above 6 kHz against 22 below 250 Hz, floor-level bins won on
population and the panel read BASS 5.0% where the bench read 43.9%.

`compute_bench(waveform, sample_rate)` in `audio_io.py` runs once per execution,
on the same tensor that produces the WAV. It returns peak, RMS (in two
conventions — see below), crest, DC offset,
L/R correlation, contiguous band shares, HF outliers, and two clipping counts:

- `over_fs` — samples exceeding full scale, i.e. what `save_wav`'s clamp destroys
- `clipped_samples` — what ends up flattened in the written file

It runs **before** the clamp deliberately, so a generation that overshoots full
scale reports the peak it actually produced.

Band energy uses a Welch-style average (8192-point Hann, 50% overlap) rather than
one transform of the whole file: flat memory on a long take, steadier estimate.

### Two RMS conventions

A standalone bench node will usually disagree with this one about RMS, and the
disagreement is arithmetic, not a bug. There are two defensible ways to reduce a
stereo file to one level:

| Key | Formula | What it answers |
|---|---|---|
| `rms_db` | `sqrt((ΣL² + ΣR²) / 2n)` | how much energy is in the stereo file |
| `rms_mono_db` | `sqrt(Σ((L+R)/2)² / n)` | what a mono-summing meter reads |

For channels of equal power the two differ by exactly

```
Δ dB = 10 · log10((1 + r) / 2)
```

where `r` is the L/R correlation `compute_bench` already reports. So:

| `r` | mono downmix reads |
|---|---|
| 1.000 | the same |
| 0.900 | −0.22 dB |
| 0.591 | −0.99 dB |
| 0.000 | −3.01 dB |

This is the whole explanation for the −14.15 vs −15.14 dBFS split seen against
the separate Bench Metrics node on a take with `lr_corr` 0.591 — that node
downmixes to mono first (`y_mono = (L + R) / 2`) and this one does not. Both
figures are correct answers to different questions; the downmix loses whatever
the two channels do not have in common, which is exactly the point of a mono
compatibility check and exactly the wrong thing for a level reading.

The strip displays `rms_db`. `rms_mono_db` is returned but not displayed, so a
logged take can be compared against a mono-summing meter after the fact without
re-measuring the audio.

**Note that neither of these is the LUFS badge.** `compute_lufs` K-weights a mono
downmix per BS.1770 and applies the −0.691 offset; it will not match either RMS
figure and is not meant to.

### Integration coverage

Every APG figure is conditional on the window it was integrated over, so that
window is a value rather than an assumption. `acc.windowStart` / `windowEnd` are
stamped from the same silence gate the sums use, and `coverage()` returns the
fraction of the take they span.

It is rendered above the rows — `INTEGRATED 0:00–1:40 · 45% of take` — because
without it a partial reading looks like a whole-take one and appears to
contradict the bench strip, which genuinely is whole-take. Neither is wrong;
they answer different questions, and the panel previously never said which.

An automatic restart (a backward seek past 2%) marks the header with `↺` and is
counted. It used to happen silently, leaving the panel describing a short recent
window under a label that implied the whole take.

**Coverage gates two things.** Generation-stage hints are suppressed below 80% —
a claim about the take cannot be made from part of it, while level faults still
fire because they are whole-file. And a frozen reference stores the coverage it
was taken at: if it differs from the current one by more than 5 points the delta
column greys out and the footer says so, because comparing a reference frozen at
45% against a take read at 85% compares unequal fractions of two different
things. That comparison is the panel's whole purpose, and it was quietly broken.

### The panel_info output

The node returns a single `STRING` named `panel_info`: the same figures the
bench strip draws, rendered for another node to consume. `nova_player/
panel_info.py` builds it from the identical payload the front end receives, so
the two cannot drift.

The `panel_format` widget selects the shape:

| Value | Shape | For |
|---|---|---|
| `json` | nested object: `file`, `levels`, `clipping`, `bands_pct`, `warnings` | a database, or anything that parses |
| `text` | the strip as it reads on screen, aligned | a display node |
| `csv_row` | one row, `CSV_COLUMNS` order, properly quoted | appending to a log |

Every value appears on the panel, formatted by the same rules — `fmtDb`, the
`—` for a missing figure, `none` for no clipping, `mono` for a mono take. The
one addition is `generated_at`, which a logged row needs and the panel does not.

**If the panel and this output ever disagree, `panel_info.py` is wrong.** It
carries a Python port of `fmtBytes`, deliberately including JS's
round-half-up behaviour, because `round()` in Python rounds halves to even.
`dev/tests/test_panel_info.py` pins the formatting rules.

`CSV_COLUMNS` is append-only. Inserting a column silently shifts every column
after it in a log the user has already been writing to.

[Full notes →](design/09-bench-panel.md)

---

## Recorded sequences

A standard feature for decorative renderers: the user records themselves
changing a view's settings and replays it, once, N times or in a loop.
A renderer opts in with `sequences: true`; `registry.supportsSequences(id)`
also requires a non-empty `params`. Halo and Ribbon have it.

| Piece | Where |
|---|---|
| File API, validation, `SequenceRecorder`, `SequencePlayer` | `web/core/sequences.js` |
| One recorder and one player per node; playback layer | `host.js` (`seq*` methods, `_seqTick`) |
| The drawer section | `settings-panel.js` `sequencesSection()` |
| Storage, safe names, no overwrites | `nova_player/sequences.py` |

**Recording** snapshots the renderer's settings at Start, then logs every
`setParam` for that renderer with the wait since the previous change. Changes
to the same key within `MERGE_MS` (30 ms) merge, so a slider drag replays
smoothly without logging every pixel. A recording stops itself at 20 000
steps, and switching view mid-recording saves what was recorded.

**The clock follows the song.** Recording and playback both use
`host._seqNow()`, a clock that advances only while the song is playing, or
always when no song is loaded and the idle demo runs. Time spent with the music
paused is therefore not recorded as a wait: a user can pause, think, change a
setting and resume, and changes made while paused land on the same instant.
Same-key changes then merge, keeping only where the setting ended up. A playing
sequence pauses with the music and stays in step with it.

**Playback** is a temporary layer: `paramsFor(id)` merges the player's params
over the node's own, and nothing is written to `state.overrides`. After each
change the renderer's `resize()` is called so it can drop setting-dependent
caches. A stalled tab catches up by walking the missed steps. When playback ends or is stopped, the node is as it was. A
manual `setParam` on that renderer during playback stops it, handing control
back to the user.

**Validation happens at play time**, per setting, against the renderer's
schema (`checkSetting`): unknown key, wrong type (`toggle` wants a boolean,
`select` a string among its options or `aliases`, `range` a finite number) or
outside `min..max` means that one setting is skipped. A skipped step still
takes its time, so the rest stays in sync. The drawer reports how many
settings were ignored.

**Files** live in `<ComfyUI>/user/nova_player/sequences/<renderer>/<name>.json`
(falling back to `output`, then the package; `NOVA_SEQUENCES_DIR` overrides).
The `user` folder is used because a reinstall replaces the package directory.
Version 1:

```json
{ "format": "nova-player-sequence", "version": 1, "renderer": "halo",
  "name": "Spinning Fury", "created": "…",
  "start": { "tilt": 0, "spin": 0.04 },
  "steps": [ { "wait_ms": 1200, "key": "tilt", "value": 35 } ],
  "end_ms": 3000 }
```

Names are cleaned to letters, digits, space and `- _ . ( ) ' & ,`. Every path
is resolved and checked to stay in the folder. A save never overwrites: a clash
becomes `Name (2)`. Files that are not JSON are listed with an error so they
can still be deleted.

**Keeping old recordings working** is the renderer author's job and is cheap.
Keep param keys stable, only widen ranges, and when renaming a `select` option
list the old value in `aliases` (Halo maps `circle → spin` and
`sideways → rotate` that way).

---

## Background images

A picture behind a decorative view, with effects that follow the music. Off by
default; per node, like every other renderer setting.

A renderer opts in with `backdrop: true`; `registry.supportsBackdrop(id)` is
the test. The registry then merges `BACKDROP_PARAMS` (all keys `bg*`, all
tagged `section: "background"`) into that renderer's `paramSchema`, so they are
saved, reset, recorded in sequences and validated exactly like its own params.
The drawer leaves `section`-tagged params out of `⟨View⟩ · Settings` and builds
a `⟨View⟩ · Background` section from them.

| Piece | Where |
|---|---|
| Params, image loader, bass follower, `drawBackdrop()` | `web/core/backdrop.js` |
| Drawing it before `renderer.frame()` | `host.js` `_draw()` |
| The drawer section | `settings-panel.js` `backgroundSection()` |
| Listing and serving files, safe names | `nova_player/backgrounds.py` |

**Drawing order.** `host._draw()` calls `drawBackdrop(gfx, rect, sig, onLoad)`
first and sets `gfx.backdrop` to its result (true only when an image was
actually drawn). A renderer that paints an opaque background must skip it when
`gfx.backdrop` is true — Halo does `if (!gfx.backdrop) fillRect(...)`.
Everything else draws on top unchanged. A throw in the backdrop is caught and
logged; the renderer still draws.

**Source** (`bgSource`): one image (`bgImage`) or an image sequence
(`bgFolder`, `bgFps`, `bgLoop`, below). **Effects** (`bg*` params): fit (cover / contain / stretch), darken, blur,
saturation, vignette, bass zoom pulse with its own sensitivity, beat flash,
bass shake with **Shake vibrate** (`bgShakeBuzz` 0–1: blends the smooth
wobble into a frame-by-frame back-and-forth jitter of random size, driven by
the un-smoothed bass level `store.bdRel` instead of the envelope; offsets are
left in `store.bdShakeX/Y`), slow drift (pan + breathe), slow rotate, colour
cycle (hue-rotate).
Blur and saturation are baked into an offscreen copy keyed on
image | size | fit | blur | saturation | dpr, so a static setting costs one
`drawImage` per frame; only colour cycle uses a live canvas filter. Motion is
accumulated from `dt` (a speed change never jumps). For cover and stretch the
zoom never drops below what hides the edges for the current offset and angle.

**The bass follower** averages 30–160 Hz (`freqDb` when present, else bytes),
then normalises against a slow floor and a 2 s peak so the pulse works at any
loudness. Attack 0.3 / release 0.85 smoothing; a beat is the level jumping
0.28 above its 0.6 s average, at most every 180 ms, and drives the flash. Paused
audio holds the last level. `needsOf()` turns on `freq` for any backdrop
renderer.

**Images** load once per page into a shared cache keyed by name
(`loading` / `ready` / `error`); a load or failure calls back so the node
redraws and the drawer updates. The drawer's ↻ re-reads the folder and clears
the cache, so a replaced file is fetched again. A saved name whose file is gone
shows as "(missing)" and the renderer draws its own background.

**Image sequences.** `bgSource: "sequence"` plays a sub-folder of numbered
frames (`<sequences>/<folder>/00001.png …`) instead of one image, locked to
the song: `frameIndex(sig.currentTime, bgFps, count, bgLoop)` = ⌊t × fps⌋,
wrapped when `bgLoop` is on, else clamped to the last frame. Paused holds,
seeking jumps. A frame is an image whose name ends in a number, with any prefix
(`00001.png`, `sample_01.png`), ordered by prefix then number (gaps allowed). The folder's frame list is fetched once
per page (`getFrameList`). Frames are fetched and decoded with
`createImageBitmap` (scaled down only when the view is under 1280 px wide), at
most 6 at once, into one page-wide cache capped at `FRAME_CACHE` (96) frames
and 320 MB decoded; a bitmap is `close()`d when evicted, frames idle for
1.5 s are dropped, and a load the playhead has passed is aborted. Loads are
aimed at where the playhead will be when they finish (running load time ×
fps, up to 0.75 s ahead), so a machine that cannot decode every frame shows
evenly spaced frames on time instead of every frame late. What is drawn: the
exact frame, else the newest decoded frame before it but never older than the
one on screen, else the frame on screen — never a frame from ahead, never a
step back (a seek or loop wrap resets that). On an idle node (`sig.demo`, the
synthetic demo) the sequence runs on its own smooth clock: the demo's playhead
is made up, repeats every 18 s and ticks at 15 Hz.

The first version cached up to 96 full-size `Image`s (≈ 800 MB of decoded
1080p), requested every frame of a 1.5 s window at once and fell back to frames
up to 3 s behind or ahead. On a user's machine at a high fps it fell further
and further behind and jumped between scenes; and the idle demo's throttled
ticks reset `sig.currentTime` to 0 on most frames, flicking the background
back to its first frames. `dev/tests/seqstreamtest.mjs` covers both.

**Sequence extras** (opt-in params): `bgPingPong` maps the linear frame
number to 0 … n−1 … 1 (period 2n−2); `bgBlend` draws the next frame over the
current one with alpha = the fractional position (two bake slots in
`baked()`, so the next frame's copy is reused when it becomes current);
`bgBeatStep` ("Move on the beat") accumulates the position on the song
clock: each beat (`store.bdBeats`) adds (1 − `bgBeatRest`) × perBeat frames
to a reservoir drained with an ease-out (τ = min(0.16 s, 0.3 × interval)),
plus a steady glide of `bgBeatRest` × fps, rising to the full fps once no
beat came for 1.6 intervals; perBeat = max(1, fps × interval), the interval
an average of beat gaps between 0.25 and 1.2 s (`store.bdBeatIv`). Pausing
holds it; offline renders move identically; `bgKenBurns` /
`bgKenZoom` zoom 1+z/2 … 1+z and pan ±z/4 per frame across its visible time
(direction hashed from the frame number; a single image swings over 20 s).
"Never step back" is now judged on the linear frame number. `bgFps` goes
down to 0.1.

**Speed follows music** (`bgFpsReact`, 0–60 %): the frame position is then
accumulated instead of computed — `pos += Δsong × fps × (1 + react × drive)`,
where Δsong is the song clock's progress (so pause holds; a jump of more than
1 s or backwards resets `pos = time × fps`) and `drive` ∈ [−1, 1] is
`3 × (push − avg)`: `push` = 0.65 × bass envelope + 0.35 × level, smoothed
over 0.35 s, `avg` its 8 s average. Relative to the song's recent level, so
over a whole song the rate averages near the set fps. `store.bdRate` holds the
current factor. `dev/tests/bgspeedtest.mjs`. Frame URLs carry a `?v=` that ↻ changes, and the route
sends `max-age=600`, so replaced files are refetched only on ↻. Each new frame
rebakes the blur/saturation copy, so blur on a sequence costs one filtered
`drawImage` per frame. The drawer shows `N frames · length at fps · then
loops/holds` to help match the folder to the song; matching is the user's job.

**Files.** Pictures live in `<ComfyUI>/user/nova_player/backgrounds/`, at its
top or one sub-folder down (a grouped picture's name is `<folder>/<file>`, and
the list carries `group`). Image sequences are sub-folders of
`<ComfyUI>/user/nova_player/sequences/`, the folder recorded setting sequences
use (`sequences/<renderer>/<name>.json`; JSON-only folders have no frames and
are never listed). Fallbacks `output/`, then the package's `/backgrounds/` and
`/sequences/`; `NOVA_BACKGROUNDS_DIR` and `NOVA_SEQUENCES_DIR` override. One
set of folders for every view. PNG, JPG, WebP, GIF, BMP, AVIF; files over
64 MB are ignored. The listing returns `folder` and `seqFolder`; the drawer's
hint shows the one for the chosen Source. The server only lists and reads:
every path part must be a plain name (not hidden, no separators), the file an
image, and its realpath inside its folder (symlinks out are refused).

**Samples** ship in `nova_player/samples/backgrounds/sample/default_sample.png`
(1280×720) and `nova_player/samples/sequences/sample/sample_01…12.png`
(480×270). They are listed (`sample: true`) and served straight from the
package after the user's folders, so nothing is copied; a user folder of the
same name wins. **Old workflows:** a sequence still inside `backgrounds/` is
played when named (`folder_for()` falls back to it) but no longer listed.

---

## Video export

`web/core/video-export.js` + `host.videoStart/videoStop/videoCancel/videoState`
+ the drawer's `videoSection()` (shared by every view, like Display). Options
live in the node state as `state.video` (`size`, `fps`, `mbps`, `format`,
`fromStart`; `normaliseVideo` clamps them) and are saved with the workflow.

**Recording.** Start seeks to 0 (if `fromStart`), awaits `engine.play()`, then
`engine.captureAudio()` connects the graph's `MediaElementSource` to a
`MediaStreamDestination` — before the gain node, so volume and mute do not
reach the file. A `VideoRecording` owns an offscreen canvas at the file size,
`canvas.captureStream(0)` plus that audio track, and a `MediaRecorder`
(1 s timeslice, chunks in memory). If no audio graph can be built the video is
recorded silent and the drawer says so.

**Frames.** Each `_draw()` calls `_videoFrame(sig, L)`: when `rec.due()` (once
per 1/fps), it draws the active renderer again — backdrop first, as on the
node — into the offscreen canvas, then `pushFrame()` calls the track's
`requestFrame()`. (With a fixed `captureStream(fps)`, Chromium took frames from
a canvas outside the document only about once a second.) The drawing uses its
own renderer store, so the node's smoothing and phases are untouched, and gets
`renderer.resize()` whenever its params change (compared as JSON per frame).
It is laid out at the node's proportions and scaled: logical height = the
node's visualisation height clamped to 240–1080, `ctx.setTransform(k)` with
`k = fileH / logical`, `gfx.dpr = k`. So text and line widths keep their
relation to the picture, only sharper. The surface colour fills the frame
first. Only the visualisation is drawn: no chrome, bench strip or drawer.

**First frame.** Before playback starts, `primeBackdrop()` loads the
background's first image or sequence frame at the file's size (≤ 4 s), and
the `MediaRecorder` starts only after the first real frame has been handed to
the track (`armed` → `warming` → `recording`). Started earlier, the file
opened on the empty canvas: one black frame, which YouTube can pick as a
thumbnail.

**Ending.** The recording stops and saves when the media element reports
`ended`, or — with loop on — when `currentTime` jumps back by more than 0.5 s
after passing 1 s (one pass). Pausing the song pauses the MediaRecorder; a seek
just continues. Stop & save, Discard, closing the node (saves), and new audio
arriving (saves) also end it. Save = `Blob` → object URL → a hidden
`<a download>` click; the URL is kept for "download again" and revoked on the
next save. File name: `<song>_<view>_<yyyymmdd-hhmmss>.<ext>`.

**Format.** `pickMime()` prefers H.264/AAC MP4 (`avc1…,mp4a…`), then WebM
(VP9/VP8 + Opus). A bare `video/mp4` is used only when MP4 is asked for by
name: plain Chromium accepts it and writes VP9 inside MP4, which many players
refuse. While recording, the drawer shows size, fps, format, bytes, and a
warning when fewer than 80 % of the frames could be drawn (too slow a machine
for that size).

**Extras** (all opt-in, `state.video`): `fade`/`fadeSec`: `fadeFactor(o,
recT, songT, dur)` darkens the frame and drives a GainNode inserted between
the song and the MediaStreamDestination (`captureAudio().gain`). `title`,
`titleText`, `artistText`, `titlePos`, `titleHold`; per line
`titleFont`/`artistFont` (a `TITLE_FONTS` key: a CSS family with fallbacks;
`custom` uses `titleFontName`/`artistFontName`, cleaned to letters, digits,
space, `_` and `-` by `fontFamily()`), `titleSize`/`artistSize` (30–300 % of
6 % / 3.6 % of the frame height) and `titleColor`/`artistColor` (`#rrggbb`);
and `logo`, `logoImage`
(a backgrounds-folder picture), `logoCorner`, `logoSize`, `logoOpacity`:
drawn by `drawOverlays()` on the finished frame (and on the node as a preview
while the Save-as-video section is open). `mbps: 0` = `videoMbps()`, YouTube's
recommended rate for the size/fps × 1.5. Size `2160p`. `saveTo` download /
output / both: output POSTs the Blob to `/nova_player/videos?name=…`
(`nova_player/videos.py`: safe name, .mp4/.webm only, never overwrites,
streamed to a hidden temp file then renamed, 8 GB cap).

**Offline render** (`offline: true`, `core/offline-render.js`): the song is
fetched from `/nova_player/audio/<file>` and decoded at 48 kHz; an
OfflineAudioContext runs the same analyser graph (same FFT size, smoothing)
and is suspended at every frame time; `AudioEngine.offline()` reads it
through the normal `update()` (analyser read rate kept at the live 30 Hz), so
renderers see the live signal. The host draws each frame with a virtual clock
(`now = 10⁶ + t·1000` ms, `phase = t·60·0.07`) through the same
`_drawVideoFrame()` as real time, waiting (≤ 1.8 s) for `backdropSettled()`
(the exact sequence frame) before encoding. WebCodecs VideoEncoder (VP9 at
the level for the size, else VP8; keyframe every 2 s) and AudioEncoder (Opus
192 kbit/s, fade applied to the samples) feed `core/webm-muxer.js`, a small
dependency-free Matroska writer (SeekHead, Info, Tracks, Clusters on video
keyframes, Cues). A recorded sequence playing at the start is cloned
(`clonePlayer`) and ticked on the virtual clock. Progress, speed and ETA in
`videoState().rendering`; cancel via an AbortController.

**Limits.** Real-time recording happens in real time (use offline for more). A hidden tab stops `requestAnimationFrame`, so the
video freezes while the audio continues — the drawer asks to keep the tab
visible. Memory holds the whole file until it is saved (about 90 MB per
minute at 12 Mbit/s).

## Drawer cards

Inside a section, related controls sit in `.nova-card` panels: rounded,
tinted with an accent from `CARD_HUES` (in order, so neighbours differ), with a
small uppercase title. Renderer params opt in with a `group` name
(`{ group: "Spikes", type: "range", … }`); `groupedRows()` makes one card per
group in order of first appearance, and params without one share a
"Settings" card. Background params carry Picture / Sequence / Look / Music /
Motion; Sequences, Save as video, colours and Display build their cards
directly.

## Where settings are stored

**On disk** (`config/`), shared by every node:

- `color_config.json` — named themes, each a full set of role tokens
- `system_config.json` — engine defaults, UI defaults, renderer params,
  `appearance` (text scale, bar relief, colour mixing)

**In the workflow** (the node's serialised widget value), per node:

```js
{ viewMode, volume, muted, looping, theme, panelOpen, panelWidth,
  benchOpen, benchHeight, openSection, colorScope,
  overrides: { roles: {}, renderers: {} } }
```

Deltas only, enforced in `state.js`. Legacy shapes — a bare string, the old
`{viewMode, volume, muted}` object, a removed mode name, `null` — all migrate.

Writes are atomic (temp file + `os.replace` + fsync) behind a lock, because the
node's `run()` is on a different thread from the aiohttp handlers.

---

## HTTP endpoints

All under `/nova_player/`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/peaks/{filename}` | waveform peak data |
| GET | `/audio/{filename}?fmt=` | the audio as wav, flac or ogg (soundfile) |
| GET | `/config` | `{themes, activeTheme, renderers, system, version}` |
| GET | `/config/version` | integer, bumped on write — the front end polls this, not the blob |
| POST | `/config/theme` | create or update a named theme, validating every colour |
| POST | `/config/active-theme` | switch theme |
| POST | `/config/appearance` | text scale, bar relief, colour mixing |
| POST | `/config/renderer/{id}` | persist one renderer's params |
| POST | `/config/reload` | re-read from disk |
| DELETE | `/config/theme/{name}` | delete a theme |
| GET | `/sequences/{renderer}` | `{folder, items: [{name, steps, duration_ms, error?}]}` |
| GET | `/sequences/{renderer}/{name}` | one sequence file |
| POST | `/sequences/{renderer}` | save `{name, sequence}`; returns the name used |
| DELETE | `/sequences/{renderer}/{name}` | delete one sequence |
| GET | `/backgrounds` | `{folder, items: [{name, bytes}], folders: [{name, frames, first, last}]}` (creates the folder) |
| GET | `/backgrounds/file/{name}` | the image itself |
| GET | `/backgrounds/file/{folder}/{name}` | a picture in a sub-folder of backgrounds |
| GET | `/backgrounds/seq/{folder}` | `{frames: [names]}` in numeric order |
| GET | `/backgrounds/seq/{folder}/{name}` | one frame (`max-age=600`) |

Every filename is basenamed and its realpath verified to stay inside the temp
directory — the original passed URL input straight to `os.path.join`.

---

## Local development and tests

Run the entire UI without ComfyUI:

```bash
python3 dev/devserver.py --port 8731
# -> http://127.0.0.1:8731/dev/harness.html
```

The harness feeds every renderer a synthetic signal, and the dev server answers
the real config endpoints from the real `NovaConfigManager`, so panel writes are
exercised against the actual code.

The test suite lives in `dev/tests/` and has [its own README](../dev/tests/README.md)
covering what each suite checks and how to run them. Two things to know:

- **Reset the config before `paneltest` and `scopetest`.** Both assert that a
  colour *changes* to a particular value; a leftover theme that already holds
  that colour makes them fail for no reason.
- **`zoomtest.mjs` prints two blocks.** The first deliberately restores the old
  broken pointer mapping to demonstrate the bug — its failures are the expected
  result.

Run `node dev/lint-templates.mjs` after touching any inline stylesheet.

---

## Known traps

Every one of these has actually happened here.

**Never mix `getBoundingClientRect()` with `ResizeObserver.contentRect`.**
ComfyUI positions DOM widgets under a CSS transform for zoom, so two pixel
spaces coexist: the observer reports untransformed layout pixels (what
`layout.js` works in), the bounding rect reports post-transform pixels (what
pointer events arrive in). Mixing them broke every control at any zoom ≠ 1.0.

**A backtick inside a CSS comment in a template literal** terminates the string
and makes the module a load-time syntax error. `dev/lint-templates.mjs` exists
because this was done twice.

**`display` beats `[hidden]`.** An element with an explicit display value
outranks the UA `[hidden] { display: none }` rule. The panel needs
`.nova-panel [hidden] { display: none !important; }`.

**`createMediaElementSource()` may only be called once per media element.**
Calling it again throws `InvalidStateError`, which is easy to swallow into a
generic "analyser unavailable" and leaves every meter dead until re-run. The
engine caches the whole graph per filename.

**Module-level mutable state is shared between nodes.** A `smoothedCorr` at
module scope meant two players fought over one needle. Use `gfx.store`.

**A shallow merge into the defaults dict lets user data become the default.**
`deep_merge` must deep-copy, or the first saved theme mutates `defaults.py` in
memory and the fallback path serves user data.

**Synthetic test material is not real audio.** A FLUX ceiling derived from a
synthetic loop pinned immediately on a real render — looped synthetic material is
far more self-similar frame to frame than music. Bracket your scale with
synthetic extremes if you like, but calibrate against a real file.

**A horizontal slice through a horizontally-drawn bar is uniform by
construction.** More generally: when a pixel test says a visual effect is
missing, check the axis you are sampling before you check the code.

**`palette.name` is not a cache key.** It is the *theme's* name, and a per-node
colour override does not change it — `setRole()` writes to
`state.overrides.roles` and leaves the active theme alone. Three renderers keyed
cached pixels on it (waveform's offscreen bar buffer, combined's, and spectrum's
fill gradient), so an edited colour kept blitting the stale bitmap. It looked
like the colour picker was broken *except* when the user also moved a renderer
slider, because `setParam()` explicitly nulls the waveform cache. Key on
**`palette.revision`**, which `resolvePalette()` bumps for every distinct
palette it builds. `dev/tests/colorlive.mjs` pins this.

**A superset counter must never be added to the subset it contains.**
`compute_bench` counted `over_fs` (`|x| > 1.0`) and `at_ceiling`
(`|x| >= 32767/32768`) and reported `at_ceiling + over` as `clipped_samples`.
Every over-full-scale sample is also above the ceiling, so the overshoot was
counted twice and a take with 87 clamped samples reported 174 — always exactly
double, which is how it was spotted. `clipped_samples` is now `at_ceiling`
alone, and is a superset of `over_fs` by construction. Rows logged by
`panel_info` before 2.2.2 carry the inflated figure.

**A hypothesis must not outrank a measurement.** Clipping reduces crest, so a
take with a gain fault reads as "low crest" and the hint line answered "lower
cfg_scale" — sending the user to re-render for five minutes chasing a fault no
value of cfg_scale could touch. `suggest()` is now tiered with hard precedence:
level faults (from the pre-clamp Python bench) suppress master-stage hints,
which suppress generation-stage hints. Not a ranked list — suppression, because
a confident wrong hypothesis is worse than none. The level tier cannot be
derived from the meter's own rows: it measures the decoded WAV, which is already
clamped, so the overshoot is gone by the time it looks. That is why `gfx.bench`
exists.

**ComfyUI frontend 1.45 replaced LiteGraph's slot layout.** `getConnectionPos`
still exists and still returns whatever you make it return, but it drives
neither layout nor drawing: nodes now carry `arrange()`, `_measureSlots()`,
`drawSlots()` and `_arrangeWidgets()`, and every slot has its own
`boundingRect` and `pos`. An override there is inert, and can disagree with the
renderer about where a link attaches. Measured on a live node — the override
was installed and returning two-column coordinates while the node drew one
column.

**That frontend also gives every widget its own inline input slot.** A node with
28 widgets and one real input reports **29 inputs**. Any height arithmetic based
on `max(inputs, outputs)` is wrong by that much: halving 30 outputs on Madow
saves one row, not fifteen. Count `inputs.filter(i => !i.widget)` for real
input rows.

**`LiteGraph` is a global, not a named export of `app.js`.** Importing it as
one is a load-time failure that takes the whole extension module with it — the
preset bar included — which is far worse than the tall node the import was
meant to fix. Read it from `globalThis` at call time, not at module scope: an
extension can be evaluated before the global is assigned.

**A flex child will not shrink below its content without `min-height: 0`.**
`.nova-panel__theme` was `flex: 0 0 auto`, so it grew with every row added to it
and, on a short node, pushed the section accordion down behind the footer until
no section could be clicked. It is now `0 1 auto` with a `max-height` and its own
scrollbar, and `.nova-panel__body` carries `min-height: 0`. Adding a row to the
theme block is safe again; it was not.

**`ctx.shadowBlur` costs what the path costs, not what the radius costs.**
Canvas shadows take a slow rasteriser path. On a 1760x600 canvas, blurring the
spectrum's ~1760-segment curve cost ~9.4 ms per frame, and blur radius 12
measured the same as radius 4 — so there is no "turn the glow down" fix, only a
"stop using shadows on complex paths" one. Two wide translucent strokes of the
same path give a comparable bloom for a fraction of the cost. Measure with
`dev/tests/perfprobe.mjs` before and after touching anything in a frame loop.

**Never measure zoom from the element whose size depends on it.** Under
Nodes 2.0 a stylesheet elsewhere on the page overrode the canvas's inline
`width: 100%`, so it displayed at its backing-store size. `_zoom()` read the
canvas's on-screen width, the backing store was sized from `_zoom()`, and the
loop ran the render scale to its 0.5x or 2.5x clamp: the player drew
half-size in a corner, or overflowed with the transport cut off, and changed
as the graph zoomed. Zoom is now the *container's* on-screen width over its
`offsetWidth`, and the canvas is pinned in pixels with `!important`.
`dev/tests/vuenodetest.mjs` runs the player in a replica of the Vue node
layout, with and without such a rule.
