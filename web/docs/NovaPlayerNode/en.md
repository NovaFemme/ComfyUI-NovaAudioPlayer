# ComfyUI-NovaAudioPlayer

An audio player node with fourteen live visualisers, a whole-file measurement
strip computed in Python, and a theme system you can drive from inside the node.

The views: waveform, spectrum/EQ, analyzer (goniometer + phase correlation),
spectrogram, combined, peak/RMS, L/R correlation, frequency bands, combined
suite, FFT analyzer, RTA analyzer, the APG artifact meter, Halo (a
decorative burst ring) and Ribbon (a decorative 3D dotted wave), both display
only.

## Output

**`panel_info`** (STRING) — the bench strip's contents, for a display node or a
database. `panel_format` selects `json`, `text` or `csv_row`.

## A node with no audio yet

A freshly placed node is not blank. It draws the real player and animates a
synthetic signal so the visualisers show what they do, and the badge row reads
`no audio connected · press play for a demo`. Pressing play runs a four-second
clip bundled with the pack through the real analyser, so what you see is an
actual measurement rather than a mock-up.

The `audio` input is optional. A workflow with an unwired player still runs:
the node stays in this idle view and its `panel_info` output is empty.

Nothing loads or plays until you press it. Wire an `AUDIO` in and the demo
stops for good. `ui.idle_demo: false` in the system config turns the animation
off.

## Downloads

WAV, FLAC and OGG, written by `soundfile` in-process. No lossy formats, by
decision rather than by accident.

This node measures, and its own SAT row reads `0.0000%` on a 320k mp3 — the
number does not fail, it stops meaning anything. Offering a lossy download from
the measurement node would hand you a file its own panel cannot read honestly.
For delivery use **Nova Save Audio FLAC 24/16-bit** or **Nova Save Audio WAV
PCM16|PCM24|FLOAT32**; this arrow is for auditioning what you are measuring.

If you want an mp3, the WAV is one ffmpeg command away.

## Controls

Rest the pointer on any transport control for a hint. Turn them off with
**Control hints** in the settings drawer, next to Text size.

## What lives where

```
__init__.py              node mappings; WEB_DIRECTORY = "./web"  (declared once)
config/
  color_config.json      named themes -> colour role tokens
  system_config.json     engine defaults, UI defaults, renderer parameters
nova_player/
  node.py                the node: render audio, compute peaks/LUFS, emit a payload
  audio_io.py            save_wav, compute_lufs, build_peaks, compute_bench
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
  renderers/
    registry.js          the single list everything else is derived from
    waveform.js  spectrum.js  analyzer.js  spectrogram.js
    peak_rms.js  lr_correlation.js  freq_percentages.js
    fft_analyzer.js  rta_analyzer.js  projected_guidance.js
    combined.js  combined_suite.js   composites: lay out rects, delegate
    _template.js         copy this to add a view mode (not imported)
  ui/
    chrome.js            transport, meter, scrub, pills, hover glow, hit testing
    settings-panel.js    the HTML settings drawer, generated from schemas
    bench-panel.js       the whole-file measurement strip
    download-menu.js     the format picker
dev/                     local harness; NOT served by ComfyUI
```

## Adding a view mode

Three steps, and nothing else needs touching:

1. `cp web/renderers/_template.js web/renderers/myview.js` and fill it in.
2. Import it in `web/renderers/registry.js`.
3. Add it to the `RENDERERS` array.

The view button's label, width and cycle position; the settings-panel section
for its parameters; which analyser data the engine computes; and the minimum
size clamp are all derived from the module. Add a `mode.myview` colour role to
your theme for the pill's colour.

## Colours

Every colour is a **role**, never a literal in a draw call. Roles live in
`config/color_config.json`; a theme states only what differs from the base
theme (`nova-dark`) and inherits the rest.

Supported values: `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`.
Alpha is carried through parsing, interpolation and output.

`appearance.color_mixing` in `system_config.json` selects the blend space:

* `"srgb"` (default) reproduces the look the node shipped with, and is what the
  spectrogram's heat-ramp stops were authored against.
* `"linear"` blends in linear light — physically correct, no chalky midpoints.
  It will visibly brighten the spectrogram.

An individual ramp can pin its own space with
`{"space": "linear", "stops": [[0, "#000"], ...]}`.

## The settings drawer

Opened with the gear. It is scoped to the view you are currently looking at:
switch the view with the pill and the drawer follows. One section is open at a
time: the active view's settings, its background and sequences (decorative views only), its
colours, the shared player chrome colours, and **Display** (text size, bar
relief, control hints). Drag the drawer's left edge to widen it. Double-click a
slider to reset that setting to its default.

Nothing in it has a save button. Every edit applies to the display immediately.
Where it is *kept* is the **Edits** switch, next to the theme picker:

* **This node** (default) — the change belongs to this player alone and travels
  with the workflow. Two players on the same theme can look different. Because
  colour roles are namespaced per renderer (`gonio.*`, `spectrum.*`, `wave.*`),
  this is per-node *and* per-section: recolouring the analyzer's trace on one
  node leaves its spectrum, and every other node, untouched.
* **Theme** — the change is written to `config/color_config.json` (or, for
  parameters, to that renderer's defaults in `system_config.json`) about half a
  second later, and every player using that theme picks it up.

Rows this node is overriding are marked with an accent bar, so local and
inherited values are distinguishable at a glance. In node scope a button offers
to **apply your node's changes to the theme** when you decide they should be
shared. Node overrides survive switching themes — previewing a different theme
never silently discards them; **Reset node** clears them when you want that.

**New** and **Save as** name a theme; that is the only decision that needs
confirming, and it uses an inline field rather than a browser prompt.

## Sequences (Halo, Ribbon)

Decorative views can record you changing their settings and replay it.

1. Switch to **Halo**, open the drawer, open **Halo · Sequences**.
2. Click **● Record new…**, type a name, click **Start**.
3. Change settings. The pauses between changes are recorded. The clock follows
   the song, so pause the music to think: paused time is not recorded.
4. Click **■ Stop & save**.

Pick a sequence and click **▶ Play**; it loops, or plays a set number of times.
Your own settings are not changed, and touching a setting stops playback.
**🗑** deletes after an "Are you sure?".

Files live in `ComfyUI/user/nova_player/sequences/<view>/<name>.json`. Back the
folder up, or copy other people's files into it; the list re-reads the folder
when you choose the view. Settings a file names that this view cannot use are
skipped.

## Background image (Halo, Ribbon)

Decorative views can show a picture behind them. Off by default.

1. Put PNG, JPG, WebP or GIF files in `ComfyUI/user/nova_player/backgrounds/`,
   or in sub-folders of it (the drawer shows the path).
2. Open **Halo · Background**, press **↻**, pick an image. Picking one switches
   **Show background** on.

For an animation, put numbered frames in a sub-folder of
`ComfyUI/user/nova_player/sequences/` (`sequences/<name>/00001.png`, `00002.png` …,
or `name_01.png` …), set **Source** to
**Sequence** and pick the folder. Frames follow the song at **Playback fps**
(frame = song time × fps); **Loop the sequence** wraps, off holds the last
frame. **Speed follows music (±%)** lets the frame rate rise and fall with
the bass and loudness, by at most that much. The drawer shows how long the
frames last at that speed.

The pack includes two samples to try: the picture `sample/default_sample.png`
and the 12-frame sequence `sample`. They are read from the pack, and your own
folder named `sample` takes their place.

Effects, separate from the view in front: fit, darken, blur, saturation,
vignette, **bass zoom pulse** and its sensitivity, beat flash, bass shake
(**Shake vibrate** turns it into a buzz),
slow drift, slow rotate, colour cycle. They are ordinary per-node settings, so
they can be recorded in a sequence. Restart ComfyUI after updating the pack:
the image list is a new server route.

## Save as video

Drawer → **Save as video**: choose size (720p, 1080p, 1440p, square, vertical,
or twice the node), frame rate, quality and format, then **● Record video**.
The song plays (from the start, unless you untick that) and the active view is
recorded with the song's audio; when the song ends the file downloads. Only
the visualisation is recorded, not the controls. It runs in real time; pausing
the song pauses the recording, **■ Stop & save** saves early, **Discard**
throws it away. Keep the tab visible while recording. MP4 in Chrome, Edge and
the desktop app; WebM in Firefox.

Optional (toggles): fade in/out; title + artist overlay (font, size and colour per line); logo from the
backgrounds folder; 4K; Quality "YouTube" (recommended bit rate); Save to
Downloads / ComfyUI output (`output/nova_player/videos/`) / both; **Render
faster than real time** (whole song, every frame, WebM, needs WebCodecs).
Image sequences add ping-pong, blend between frames, move on the beat (surges on each beat, glides between)
and Ken Burns. Settings in the drawer are grouped into coloured cards.

## Where settings are stored

```
built-in defaults  ->  config/*.json  ->  active theme  ->  per-node overrides
```

A node stores only the theme's *name* plus whatever it changed, so a workflow
never carries a full palette. "Save theme" in the panel promotes the node's
overrides into a named theme on disk and clears them from the node.

## HTTP endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/nova_player/peaks/{filename}` | waveform peak data |
| GET | `/nova_player/audio/{filename}?fmt=…` | original or transcoded audio |
| GET | `/nova_player/config` | full snapshot |
| GET | `/nova_player/config/version` | cheap change poll |
| POST | `/nova_player/config/theme` | create/update a theme |
| POST | `/nova_player/config/active-theme` | switch theme |
| POST | `/nova_player/config/renderer/{id}` | persist renderer params |
| POST | `/nova_player/config/reload` | re-read both files from disk |
| DELETE | `/nova_player/config/theme/{name}` | delete a theme |
| GET | `/nova_player/backgrounds` | list background images and the folder |
| GET | `/nova_player/backgrounds/file/{name}` | one background image |
| GET | `/nova_player/backgrounds/file/{folder}/{name}` | one image in a sub-folder |
| GET | `/nova_player/backgrounds/seq/{folder}` | frame names of an image sequence |
| GET | `/nova_player/backgrounds/seq/{folder}/{name}` | one frame |

A missing or malformed config file never stops the node: values fall back to
`nova_player/defaults.py` and the parse error is logged with its line number.

## Local development

```
cd ComfyUI-NovaAudioPlayer
python3 dev/devserver.py                    # then open the URL it prints
python3 dev/devserver.py --port 9000        # if 8731 is taken
```

The script locates the package from its own path, so it also works when called
by absolute path from anywhere. It serves the package directory and answers the
config endpoints from the real `NovaConfigManager`; `folder_paths` is stubbed in
`dev/stubs/` because that module only exists inside a ComfyUI process.

Open `http://127.0.0.1:8731/dev/harness.html`, or
`dev/harness-zoom.html` to exercise the same player inside a CSS transform at
several graph-zoom levels (`window.__setZoom(1.75)` in the console). The harness feeds every renderer
a synthetic signal, so every view and the settings drawer can be exercised
without ComfyUI or an audio file.

Nothing under `dev/` is served by ComfyUI — only `web/` is (`WEB_DIRECTORY`).
