# Test suite

Headless Playwright checks that run against `dev/devserver.py`. They exercise
the real modules in a real browser — no mocks — so a pass means the thing works
where it actually runs.

## Running

    npm install -g playwright && npx playwright install chromium
    python3 dev/devserver.py --port 8731 &
    node dev/tests/apgtest.mjs

Every suite gets Playwright through `dev/tests/_pw.mjs`, which resolves it from a
local install, then `$PLAYWRIGHT_PATH`, then the global npm root. Nothing here
hard-codes a path any more — they used to, and the suite only loaded on the one
machine that path existed on.

Screenshots go through `dev/tests/_shots.mjs`, into `dev/tests/_shots/` or
`$NOVA_SHOTS`. Four suites used to write to an absolute path from the container
they were written in and died with ENOENT on the last line, *after* printing
every PASS — so the run looked like a crash when the checks had all passed.
A screenshot is a debugging aid; `snap()` logs and carries on rather than
ending a run over one.

**Reset the config before `paneltest` and `scopetest`.** Both assert that a
colour *changes* to a particular value, so a leftover theme from an earlier run
that already holds that colour makes them fail for no reason:

    rm -f config/*.json
    curl -s -X POST http://127.0.0.1:8731/nova_player/config/reload

## What each one covers

| Script | Checks |
|---|---|
| `allcontrols.mjs` | Every chrome control: hit-testing, hover, click, drag, seek |
| `paneltest.mjs` | Settings panel — scoping, autosave, accordion, resize, name dialog |
| `scopetest.mjs` | Per-node vs per-theme colour overrides, promote, theme switching |
| `scrolltest.mjs` | Scrolling renderers are frame-rate independent |
| `cliptest.mjs` | The clip indicator never overlaps the renderer rect, at any size |
| `apgtest.mjs` | APG meter — metric maths, frame-rate independence, reference take |
| `designfix.mjs` | `freq_percentages` shares are of total energy, no bin dropped |
| `enginetest.mjs` | `AudioEngine`'s float-FFT path, with stub analysers |
| `e2e.mjs` | The float FFT flows engine → host → renderer for real |
| `calibrate.mjs` | Not a test — measures the APG bar ranges through a real `AnalyserNode` |
| `benchtest.mjs` | Bench strip — geometry, clamping, toggle, no overlap with the transport |
| `test_bench.py` | `compute_bench()` DSP: levels, both RMS conventions, correlation, contiguous bands, degenerate input |
| `realtake.mjs` | Not a test — measures a whole audio file with the renderer's formulas |
| `flatprobe.mjs` | Not a test — chooses the flat-top detector's epsilon and run length |
| `bartest.mjs` | The shared bar helper: rounding, derived relief, alpha, robustness |
| `scaletest.mjs` | Text scale (font interception, clamps, persistence) and bench resize |
| `zoomtest.mjs` | Pointer mapping under graph zoom |
| `colorlive.mjs` | A colour edit reaches the very next frame, with no cache in the way |
| `perfprobe.mjs` | Not a test — measures where the spectrum renderer's frame time goes |
| `tooltiptest.mjs` | Control hints: wording, the rest delay, and that they never escape the node |
| `test_panel_info.py` | The `panel_info` output mirrors the bench strip, in all three formats |
| `doccheck.mjs` | Every documented visualiser count matches `registry.js` (no browser needed) |
| `halotest.mjs` | Halo renderer in Chromium: roles resolve, no magenta, frame-rate independence, silence decay, stroke batching; optional outDir writes preview PNGs |
| `seqtest.mjs` | Recorded sequences through the real drawer: record → save → list → play once / loop → hand-back on manual edit → hostile file → delete with confirm → refresh on view change |
| `vuenodetest.mjs` | Player inside a Nodes 2.0 (Vue node) layout at four zooms, with and without a page rule overriding canvas size: fills the node, render scale follows zoom, clicks land |
| `tiertest.mjs` | Hint precedence: a level fault suppresses generation-stage hypotheses |
| `invariants.mjs` | Cross-path inequalities between the meter and the Python bench |
| `bgtest.mjs` | Background images: section only on backdrop views, off by default, folder listing, pick switches it on and paints behind Halo, blur/darken change pixels, bass zoom pulse (deterministic, on its own canvas), bad and missing names, off restores Halo's background, sequences validate bg settings |
| `ribbontest.mjs` | Ribbon (3D dotted wave): registered, decorative flags, no missing colour role, full-width wave with height, left→right colours, motion, frame-rate-independent phase, every main setting visibly changes the picture, silence settles, no fill over a background image, colours are roles, robustness. With an outDir, writes preview PNGs |
| `videotest.mjs` | Save as video, with a real generated song (`harness-vuenode.html?real=1`): section on every view, options saved in node state, Record plays and records at the chosen size with audio, REC badge, file downloads when the song ends, ffprobe checks size / audio / length / frame count / codec, Stop & save mid-song, pause follows the song, Discard, loop stops after one pass |
| `bgfoldertest.mjs` | Where pictures and sequences come from: sub-folders of backgrounds grouped in the picture list and not offered as sequences; sequences from the sequences folder; the folder hint follows Source; the shipped samples are listed, served and play |
| `bgfxtest.mjs` | Ping-pong (0…n-1…1), blend (grey between white and black), move on the beat (tempo, surge vs glide, keeps moving when beats stop, one image per beat for slow stills, pause holds), Ken Burns (still and per frame, no edges); all off by default |
| `offlinetest.mjs` | Video extras and Render faster than real time: options clamped, YouTube bit rates, logo corner, title timing, fade curve; a 6 s song rendered offline (VP9+Opus, exactly 180 frames, fade, title, saved to downloads and ComfyUI output), cancel halfway, real-time fade + title |
| `test_videos.py` | Save to ComfyUI output: safe names, .mp4/.webm only, never overwrite, temp-file then rename, size cap; the POST route via aiohttp |
| `bgspeedtest.mjs` | Speed follows music: exact time × fps at 0 %, faster with louder-than-recent music and slower with quieter, capped at the set %, pause holds, seek resets; priming the first frame before recording |
| `seqstreamtest.mjs` | Image-sequence streaming under load: 160 full-HD frames at 12/24/30/60 fps in real time, read back — never a frame from ahead, never a step back, exact at a rate the machine can decode, stays close behind beyond it, bounded cache; the idle demo's transport no longer drops to 0:00 between ticks |
| `bgseqtest.mjs` | Image-sequence backgrounds: folder listing, drawer source switch, frame = song time × fps, loop wraps / off holds, bounded frame cache on a 160-frame folder, host frame after a paused seek, hostile folder/frame names, sequences validate the new settings |
| `test_backgrounds.py` | Background folder reader: listing, image types only, hidden/dir/symlink-out skipped, path escapes refused, size cap, never writes; sequence folders: numeric frame order, non-frames skipped, frame and folder escapes refused |
| `test_sequences.py` | Sequence store: safe names, no path escape, no overwrite, broken files listed, per-renderer folders |
| `test_madow.py` | Madow: parameter table, validation, hashing, presets, and the Inputs/Unpack split |

## calibrate.mjs

Not a pass/fail suite. It plays synthetic material (pure tone, produced-track
mix, the same mix with transients removed, white noise) through a real
`AnalyserNode` and prints what the APG metrics read. The bar ranges and the
`suggest()` thresholds in `projected_guidance.js` come from its output. Re-run it
if you change any of those formulas, and update the constants to match rather
than guessing at them.

## test_bench.py

The only Python suite. Dependency-free — it fakes the small slice of the torch
tensor API that `audio_io` uses, so the DSP is testable without torch or ComfyUI:

    python3 dev/tests/test_bench.py

It also pins the relationship between the two RMS conventions — `rms_db` across
both channels versus `rms_mono_db` on the downmix — which differ by exactly
`10·log10((1+r)/2)` dB. See `docs/TECHNICAL.md § Two RMS conventions`.

## Reading zoomtest's output

`zoomtest.mjs` prints **two** blocks. The first deliberately restores the old,
broken pointer mapping to demonstrate the bug — its FAILs at zoom ≠ 1 are the
expected result and are what the fix is measured against. The second block is
the current code and must be all PASS.
