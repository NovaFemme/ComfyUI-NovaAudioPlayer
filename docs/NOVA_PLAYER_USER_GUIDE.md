# Nova Player 🔊 — User Guide

A step-by-step guide to the Nova Player node: playing audio, reading the
displays, changing how it looks, and recording your own visual shows.

You don't need to know anything about audio measurement to use it. If you
only want something good to look at while your music plays, skip to
[Halo](#7-halo-the-view-made-for-watching) and
[Sequences](#8-sequences-record-a-show-then-sit-back).

**Contents**

1. [Install](#1-install)
2. [Your first minute](#2-your-first-minute)
3. [The controls](#3-the-controls)
4. [The views](#4-the-views)
5. [Loudness, the bench strip and downloads](#5-loudness-the-bench-strip-and-downloads)
6. [The settings drawer](#6-the-settings-drawer)
7. [Halo: the view made for watching](#7-halo-the-view-made-for-watching)
8. [Sequences: record a show, then sit back](#8-sequences-record-a-show-then-sit-back)
9. [A background picture behind Halo](#9-a-background-picture-behind-halo)
10. [Save as video](#10-save-as-video)
11. [Tips](#11-tips)
12. [If you get stuck](#12-if-you-get-stuck)

---

## 1. Install

**From the Comfy Registry (recommended):**

```bash
comfy node install comfyui-novaaudioplayer
```

**Or with git:**

```bash
cd ComfyUI/custom_nodes
git clone https://github.com/NovaFemme/ComfyUI-NovaAudioPlayer.git
```

Then **restart ComfyUI** and refresh your browser. The node is in the node menu
under **▶️ Nova Audio → Nova Player 🔊**.

---

## 2. Your first minute

1. **Add the node.** Double-click the canvas, type `Nova Player`, press Enter.
   It is already a working player: before you connect anything it shows a
   demo signal, so you can see what each view does.
2. **Connect audio.** Drag any `AUDIO` output (a loader, a generator, a
   mastering node) into the player's `audio` input.
3. **Run the workflow.** The player loads the result and shows its waveform.
4. **Press play.** That's the round button in the middle of the bottom row.
5. **Change the view.** Click the coloured pill (it says `WAVEFORM`) to step
   through the fourteen views.
6. **Make it bigger.** Drag the node's corner. The player fills the node.

Nothing plays until you press play.

---

## 3. The controls

![The player's controls, numbered](images/guide/player-controls.png)

| # | Control | What it does |
|---|---|---|
| 1 | **Speaker** | Mute and unmute |
| 2 | **Volume** | Drag to set the volume |
| 3 | **Back** | Jump back 10 seconds |
| 4 | **Play / Pause** | Start and stop playback |
| 5 | **Forward** | Jump forward 10 seconds |
| 6 | **Loop** | Repeat the track when it ends |
| 7 | **View pill** | Click to switch to the next view |
| 8 | **Bench** | Show or hide the measurement strip |
| 9 | **Download** | Save the audio as WAV, FLAC or OGG |
| 10 | **Settings** | Open the settings drawer |

Also:

- **The long bar above the buttons** is the position in the track. Click or drag
  it to move to another point.
- **In the Waveform view**, clicking the waveform also jumps there.
- **The top-left line** shows the sample rate, mono or stereo, and loudness.
- **Rest the pointer on any button** for a hint saying what it does.

---

## 4. The views

Click the view pill to step through them. The settings drawer follows the view
you're on.

| View | What you see | |
|---|---|---|
| **Waveform** | The whole track as bars, with the playhead | ![](images/nodes/NovaPlayerNode-waveform.png) |
| **Spectrum / EQ** | Which frequencies are sounding right now | ![](images/nodes/NovaPlayerNode-spectrum.png) |
| **Analyzer** | Stereo width and phase | ![](images/nodes/NovaPlayerNode-analyzer.png) |
| **Spectrogram** | Frequencies over time, as a scrolling heat map | ![](images/nodes/NovaPlayerNode-spectrogram.png) |
| **Combined** | Waveform, spectrum and spectrogram together | ![](images/nodes/NovaPlayerNode-combined.png) |
| **Peak / RMS** | Level meters | ![](images/nodes/NovaPlayerNode-peak-rms.png) |
| **L/R Correlation** | How alike the left and right channels are | ![](images/nodes/NovaPlayerNode-correlation.png) |
| **Freq %** | How the energy divides into bass, mids, presence and highs | ![](images/nodes/NovaPlayerNode-freq-bands.png) |
| **Combined Suite** | Meters, correlation and bands in one | ![](images/nodes/NovaPlayerNode-master-suite.png) |
| **FFT Analyzer** | A detailed spectrum with peak hold | ![](images/nodes/NovaPlayerNode-fft.png) |
| **RTA Analyzer** | The spectrum in third-octave bars | ![](images/nodes/NovaPlayerNode-rta.png) |
| **APG Meter** | Artifact measurements for tuning AI generation | ![](images/nodes/NovaPlayerNode-apg.png) |
| **Halo** | A glowing ring that moves with the music. Purely for looks | ![](images/guide/halo.png) |
| **Ribbon** | A 3D wave of glowing dots that twists with the music. Purely for looks | ![](images/nodes/NovaPlayerNode-ribbon.png) |

Twelve of these are measurement views. **Halo** is different: it's made to be
watched, and it's the one with [sequences](#8-sequences-record-a-show-then-sit-back).

---

## 5. Loudness, the bench strip and downloads

**Loudness.** The `LUFS` figure at the top left is the track's overall
loudness, measured the standard way (ITU-R BS.1770). Streaming services aim for
roughly −14 LUFS.

**The bench strip.** Click the bar-chart button (8) to open a strip of
measurements for the whole file: peak level, loudness, clipping, stereo
correlation and the share of energy in each frequency band. Drag its top edge
to make it taller.

![The bench strip](images/bench-strip.png)

**Downloads.** Click the arrow (9) and choose **WAV**, **FLAC** or **OGG**.
There's no MP3 on purpose: this node is for checking audio, and lossy files
make some of its measurements meaningless. For final delivery, use the pack's
**Save Audio** nodes.

**Sending the numbers elsewhere.** The node's `panel_info` output carries the
bench strip's figures as text. Set `panel_format` to `json`, `text` or
`csv_row` and connect it to a display or logging node.

---

## 6. The settings drawer

Click the gear (10). A drawer opens on the right, showing settings for **the
view you're looking at**. Switch views and the drawer follows.

![The settings drawer](images/guide/drawer-settings.png)

**Good to know first**

- **Everything applies instantly.** There's no save button for settings.
- **Drag the drawer's left edge** to make it wider.
- **One section is open at a time.** Click a heading to open it.
- **Double-click a slider** to put that setting back to its default.
- **Settings come in coloured cards.** Inside each section, related settings
  sit together in a rounded card with its own colour and a small heading:
  Halo's settings are split into Signal, Spikes, Ring, Motion and Bubbles, the
  background into Picture, Sequence playback, Look, Music and Motion, and so
  on, so you can find the one you want at a glance.

![Settings grouped into cards](images/guide/drawer-cards.png)

### The sections

| Section | What's in it |
|---|---|
| **⟨View⟩ · Settings** | Sliders and switches for the current view |
| **⟨View⟩ · Background** | A picture behind the view, with its own effects (decorative views only, see section 9) |
| **⟨View⟩ · Sequences** | Record and replay (decorative views only, see section 8) |
| **⟨View⟩ · Colours** | Every colour the current view uses |
| **Player chrome · Colours** | Colours of the buttons, bars and text around the view |
| **Display** | Text size, bar relief and control hints |

### Colours

![Colour settings](images/guide/drawer-colours.png)

Click a colour square to pick a new colour. The small slider beside it sets how
see-through that colour is.

### "This node" or "Theme"?

The **Edits** switch at the top decides where your changes go:

- **This node:** the change belongs to this one player and is saved in your
  workflow. Two players can look different.
- **Theme:** the change is written to the theme, and every player using that
  theme picks it up.

A setting this node has changed is marked with a coloured bar beside its name.
**Reset node** (bottom right) clears all of this node's own changes.

### Themes

- Pick a theme from the dropdown at the top.
- **New** makes a fresh theme. **Save as** saves the current look under a new
  name. **✕** deletes the selected theme.

### Display

![Display settings](images/guide/drawer-display.png)

- **Text size:** makes all text and the drawer's controls bigger. Turn it up on
  a 1440p or 4K screen.
- **Bar relief:** how 3D the bars look in the meter views.
- **Control hints:** turns the hover hints on the buttons on or off.

---

## 7. Halo: the view made for watching

Click the view pill until it says **HALO**. A ring of spikes pulses with the
music, with bubbles drifting through it.

![Halo](images/guide/halo.png)

Open the drawer (the gear) to shape it. The settings, in the order they appear:

**How it reacts to the music**

| Setting | What it does |
|---|---|
| **Intensity** | How strongly the spikes react |
| **Noise floor** | Ignores quiet sound below this level |
| **High boost** | Gives the high notes more movement |
| **Even out** | Makes every part of the ring move, even where the music is quiet. Turn it up if part of the ring sits still |
| **Release** | How slowly spikes fall back after a hit |

**The spikes**

| Setting | What it does |
|---|---|
| **Streaks** | How many spikes |
| **Streak length** | How long they grow |
| **Spike width** | How thick they are |
| **Softness** | Blends the spikes into a soft glow |
| **Gradient** | Blends each spike toward the "tip" colour along its length |

**The ring**

| Setting | What it does |
|---|---|
| **Ring size** | How big the ring is |
| **Ellipse width** | Round (low) or wide (high) |
| **Fit to view width** | Stretches the ring to suit a wide node |
| **Tilt** | Leans the ring from flat (0) to upright (90) |

**Movement**

| Setting | What it does |
|---|---|
| **Motion** | **Spin**: the spikes travel around the ring. **Rotate (3D)**: the ring turns in space. **Spin + rotate**: both. **Off**: neither |
| **Spin speed** | How fast the spikes travel. Negative reverses the direction |
| **Rotate speed** | How fast the ring turns |
| **3D depth** | How solid the turning ring looks. 0 is a flat disc |
| **Beat pulse** | How much the ring swells with the beat |
| **Pulse intensity** | Turns up everything that reacts to loudness |
| **Core glow** | The soft glow around the ring's bright line |

**Bubbles**

| Setting | What it does |
|---|---|
| **Bubbles** | How many. 0 turns them off |
| **Bubble size** | How big |
| **Bubble softness** | Crisp rings (0) or soft glowing bubbles (1) |

**Colours.** Open **Halo · Colours** to set the background, the ring, the four
bubble colours and the spikes: quiet, mid and loud spikes each have a colour,
plus the tip colour that **Gradient** blends toward.

### Ribbon: a 3D wave of dots

**Ribbon** is the second view made for watching: a wave of glowing dots that
swings out of a centre line and back, fanning into a twisting 3D ribbon. Bass
moves the left end, highs the right (or bass in the middle), and the colours
run from purple to pink to pale yellow. Like Halo it has a **Background**
section and **Sequences**, and it can be saved as a video.

![Ribbon](images/guide/ribbon.png)

Open **Ribbon · Settings**:

| Setting | What it does |
|---|---|
| **Intensity**, **Noise floor**, **High boost**, **Even out**, **Release** | How strongly and how quickly the wave reacts, the same as on Halo |
| **Layout** | **Bass → highs** (bass on the left, highs on the right), or **Mirrored** with the bass in the middle for a symmetrical wave |
| **Wave cycles** | How many ups and downs across the view |
| **Wave speed** | How fast the wave travels. Negative runs it the other way |
| **Wave height** | How tall the wave can get |
| **Resting motion** | How much it moves when the music is quiet. 0 lies flat in silence |
| **Smoothness** | How smoothly the height changes along the wave |
| **Fade at the ends** | Calms the wave towards the left and right edges |
| **Beat pulse** | How much the whole wave swells with the beat |
| **Strands** | How many lines of dots make up the ribbon |
| **Sweep** | How far the inner strands trail the outer one. More sweep looks more 3D |
| **Dot spacing**, **Dot size** | How far apart and how big the dots are |
| **Inner strands fade** | Dims the strands near the centre line |
| **Glow** | A soft glow around the dots |
| **3D depth** | Perspective: how much the ribbon leans and spreads as it turns |
| **Twist** | How many turns the ribbon makes across the view |
| **Twist speed** | How fast it rolls. 0 holds it still |
| **Tilt** | Leans the whole ribbon towards you |

**Colours.** Open **Ribbon · Colours** to set the background and the three
wave colours: left end, middle and right end.

---

## 8. Sequences: record a show, then sit back

A sequence is a recording of you changing the settings. Play it back and the
view performs those changes again, with the same timing, while the music plays.
It works like recording a macro.

Sequences are available on decorative views: **Halo** and **Ribbon**.

### Record one

![The Sequences section](images/guide/drawer-sequences.png)

1. Switch to **Halo** and open the drawer.
2. Open the **Halo · Sequences** section.
3. Click **● Record new…** and type a name, for example `Spinning Fury Master`.
4. Click **Start**. The settings section opens for you.
5. **Play with the settings.** Change speeds, tilt, bubble size, anything in
   the settings list. The pauses between your changes are recorded too.
6. Go back to the Sequences section and click **■ Stop & save**.

![Recording in progress](images/guide/drawer-recording.png)

Your sequence is saved under the name you chose and appears in the list.

> **Take your time.** The recording clock follows the song. If you need to
> think, **pause the music**. Time spent paused isn't recorded, so you won't
> end up with long dead gaps. Press play again when you're ready.

### Play one

1. Pick a sequence from the list.
2. Choose how long it runs: leave **loop** on to repeat it until you stop it,
   or switch loop off and set **Play ⟨n⟩ time(s)**.
3. Click **▶ Play**. Click **■ Stop** to end it.

While it plays:

- **Your own settings are safe.** When the sequence stops, the view goes back
  to exactly how you left it.
- **The sliders move** along with the sequence, so you can see what it's doing.
- **Pausing the music pauses the sequence.** It carries on from the same spot.
- **Touching any setting stops the sequence** and hands control back to you.

### Delete one

![Delete confirmation](images/guide/drawer-delete.png)

Pick it in the list, click **🗑**, and answer **Are you sure?** with **Delete**
or **Keep**.

### Where the files are, and sharing them

Each sequence is one small file here:

```
ComfyUI/user/nova_player/sequences/halo/<name>.json
```

The drawer shows this path under the Record button.

- **Back up** that folder to keep your sequences.
- **Share** a sequence by sending someone the file.
- **Add** someone else's by copying their file into the folder. Switch to
  another view and back to Halo, and it appears in the list.

If a file contains a setting your version doesn't have, or a value that's out
of range, that one setting is skipped and the rest plays normally. The drawer
tells you how many settings it ignored.

---

## 9. A background picture behind Halo

Halo can show a picture of your own behind the ring: a photo, album art, a
space scene, or an animation made of numbered frames. The picture has its own effects that move with the music,
separate from the ring in front of it. It's **off** until you switch it on.

![Halo over a background picture](images/guide/halo-background.png)

### Where your files go

Pictures and animations live in two folders next to each other. Both are
created the first time you open the Background section:

```
ComfyUI/user/nova_player/
├── backgrounds/                 single pictures
│   ├── my-photo.jpg             ← straight in the folder
│   └── Stage Shots/             ← or in a sub-folder, to keep sets apart
│       └── guitar.png
└── sequences/                   animations (image sequences)
    └── Aurora/                  ← one sub-folder per animation
        ├── 00001.png
        ├── 00002.png
        └── …
```

- **backgrounds/** holds single pictures, either in the folder itself or one
  level down in a sub-folder. Sub-folders show up as headings in the picture
  list, so you can keep album art, photos and so on apart.
- **sequences/** holds animations. Each animation is a sub-folder of numbered
  frames. Pictures loose in `sequences/` itself aren't used. (Recorded setting
  sequences are also kept here, as `.json` files in folders named after a view
  such as `halo/`. They don't get in the way.)

The drawer always shows the folder for the source you've chosen under the
list: **Image** shows the backgrounds folder, **Sequence** the sequences
folder.

**Samples.** The pack comes with two samples, so there's something to try
straight away:

- `sample/default_sample.png`, a picture (a speaker and sound waves on dark
  blue), listed under **sample · included sample**.
- `sample`, a 12-frame animation (480×270, frames `sample_01.png` …
  `sample_12.png`), listed as **sample (12 frames, included sample)**.

They're read from the pack itself, so nothing is copied into your folders. If
you make your own folder called `sample` in `backgrounds/` or `sequences/`,
yours is used instead.

### Add your pictures

1. Open `ComfyUI/user/nova_player/backgrounds/` (the drawer shows the full
   path under the image list when **Source** is **Image**).
2. Copy your pictures into it, or into a sub-folder of it. **PNG, JPG, WebP
   and GIF** all work. Landscape pictures fit the player best.

### Show one

![The Background section](images/guide/drawer-background.png)

1. Switch to **Halo** and open the drawer (the gear).
2. Open **Halo · Background**.
3. Press **↻** to read the folder.
4. Pick a picture from the list. It appears straight away, and **Show
   background** switches on by itself.

Turn **Show background** off to go back to Halo's plain background. Your
picture and effect settings are kept for next time.

### Play an animation instead (image sequence)

Instead of one picture, the background can be a folder of numbered pictures
that play like a flip-book, in step with the song.

![A sequence folder chosen in the Background section](images/guide/drawer-background-sequence.png)

1. Inside the **sequences** folder, make a new folder, for example `Aurora`.
2. Put your frames in it, numbered in order:

   ```
   ComfyUI/user/nova_player/sequences/Aurora/00001.png
   ComfyUI/user/nova_player/sequences/Aurora/00002.png
   …
   ComfyUI/user/nova_player/sequences/Aurora/01000.png
   ```

   Most video tools can export a clip as numbered frames like this. A name in
   front of the number works too (`aurora_01.png`, `aurora_02.png` …), as long
   as every frame ends in its number. Any number of digits works, and a missing
   number is simply skipped. Files whose name doesn't end in a number are
   ignored.
3. In **Halo · Background**, press **↻**, set **Source** to **Sequence** and
   pick your folder. The list shows how many frames it has.
4. Set **Playback fps**: how many frames play per second of song.
5. **Speed follows music (±%)**: lets the animation speed up when the song
   gets more intense (bass and loudness) and slow down when it calms, by at
   most the percentage you set. 0 keeps a steady speed. It compares the music
   with the song's own last few seconds, so a loud song doesn't simply run
   fast throughout: build-ups and drops are what change the speed. 10–25 % is
   subtle; 40–60 % is dramatic.
6. **Loop the sequence** on: when the frames run out, it starts again. Off: it
   stays on the last frame.

Optional extras in the same card, all off until you switch them on:

- **Ping-pong (forward, then back):** plays the frames forwards, then
  backwards, then forwards again. A handful of images loops without a jump
  back to the start.
- **Blend between frames:** crossfades from each frame into the next instead
  of cutting. With a few images and a low **Playback fps** (it now goes down
  to 0.1, one image every 10 seconds) this turns stills into a smooth,
  dreamy animation.
- **Move on the beat:** the sequence keeps playing at about **Playback fps**,
  but bunches its movement onto the beat: on every kick it surges forward,
  then eases back into a slower glide until the next one. **Speed between
  beats** sets how much keeps moving between beats (35 % by default; 0 % =
  still between beats, 100 % = steady, the beats do nothing). The tempo is
  measured from the music. With a slow set of stills (a low Playback fps) it
  still changes image on every beat. When the beats stop, in a break or a
  quiet intro, it goes back to its normal speed within a second instead of
  freezing. With Blend on the movement is smooth.

Under the folder the drawer tells you how long your frames last, for example
*1000 frames · 41.7 s at 24 frames/s · then loops*. Matching that to your song
is up to you: for a 3-minute song at 24 fps you'd need 4320 frames to cover it
without looping.

Good to know:

- **The animation follows the song.** Pause the music and it pauses; jump to
  another point and it jumps too.
- **All the effects still work** on top of the animation, including the bass
  zoom pulse and blur.
- **Smooth playback:** frames are loaded a moment ahead as the song plays.
  JPG or WebP frames about the size of your player load fastest. Very large
  PNGs at a high fps may skip frames; the picture never goes blank, never
  jumps back, it just holds the last frame that arrived.
- **No song loaded?** On a node without audio (the demo), the sequence plays
  on its own smooth clock from start to end. With a song it follows the song.

### The effects

| Setting | What it does |
|---|---|
| **Fit** | **Fill (crop)** covers the whole view. **Whole image** shows all of it, with black bars if the shape differs. **Stretch** fills the view without cropping |
| **Darken** | Dims the picture so the ring stands out. Start around 0.3 |
| **Blur (px)** | Softens the picture. A little blur makes the ring pop |
| **Saturation** | 0 is black and white, 1 is normal, 2 is extra colourful |
| **Vignette** | Darkens the edges |
| **Bass zoom pulse** | The picture zooms in on every kick drum and eases back out. 0 is off |
| **Bass sensitivity** | How easily the bass sets off the pulse, shake and flash. Raise it for quiet or soft music |
| **Beat flash** | A short brightening on strong beats |
| **Bass shake (px)** | The picture shudders with the bass |
| **Shake vibrate** | Turns the shake from a smooth wobble (0) into a fast, buzzing vibration (1) that rattles on every bass note. Needs **Bass shake** above 0 |
| **Slow drift** | A slow pan and breathe, even with no music |
| **Slow rotate (°/s)** | Turns the picture slowly. Negative turns the other way |
| **Colour cycle (°/s)** | Slowly shifts all the picture's colours around the rainbow |
| **Ken Burns (slow zoom and pan)** | Each image slowly zooms in or out and drifts, in a different direction for each image: the classic documentary look. Works on a single picture too |
| **Ken Burns amount** | How far it zooms and pans |

**Recipes**

- **Calm:** Darken 0.4, Blur 6, Slow drift 0.5, everything else 0.
- **Club:** Bass zoom pulse 0.08, Beat flash 0.4, Bass shake 4, Darken 0.3.
- **Trippy:** Colour cycle 20, Slow rotate 2, Blur 3.

Background settings are ordinary settings: they're saved with the node, and
they're recorded in [sequences](#8-sequences-record-a-show-then-sit-back), so a
sequence can fade the picture in or turn up the pulse at the drop.

---

## 10. Save as video

Turn what you see into a video file, with the song as its soundtrack. It works
on every view, and is made for sharing a Halo show.

![The Save as video section](images/guide/drawer-video.png)

1. Set up the view the way you like it: settings, colours, background.
2. Open the drawer (the gear) and open **Save as video**.
3. Choose:
   - **Size:** **1080p** is a good default. **720p** is smaller and quicker.
     **1440p** is sharper. **Square** suits Instagram posts, **Vertical** suits
     phone stories and shorts. **Node ×2** is twice the size of the view in
     the node, with the same shape. (Hover over the list to see the exact
     pixel sizes.)
   - **FPS:** frames per second. 30 is smooth; 60 is smoother but needs a
     faster computer.
   - **Quality:** **YouTube** (the default) picks YouTube's recommended
     quality for the size and frame rate you chose. Or pick Good, High, Very
     high, Max or 4K max yourself; higher is sharper and makes a bigger file.
   - **Size 4K** (3840 × 2160) is there too, for the sharpest YouTube upload.
   - **Format:** leave on **Auto**. That's MP4 in Chrome, Edge and the ComfyUI
     desktop app, which plays everywhere, and WebM in Firefox.
   - **Start from the beginning:** on, the song starts from 0:00. Off, it
     records from wherever the song is now.
   - **Render faster than real time:** see below.
4. Optional extras, each in its own card and off until you switch it on:
   - **Fade:** **Fade in and out** fades the picture and the sound in at the
     start and out over the song's last seconds. **Fade length** sets how
     long.
   - **Title:** **Show title** puts the song title (your file name, unless you
     type one) and an optional **Artist** line over the video. Choose the
     **Position**, and **Show for** a number of seconds (it fades in and out)
     or *always*. While this section is open the node shows a preview.
     Under **Title text** and **Artist text** each line has its own **Font**,
     **Size** (% of the normal size, 30–300 %, so it looks the same at 720p
     and 4K) and **Colour**. The font has to be installed on your computer;
     if it is not, a similar one is used. Pick **Other (type a name)** to use
     any installed font by its name, for example *Bebas Neue*.

     ![The Title card: font, size and colour for each line](images/guide/drawer-title.png)

   - **Logo:** **Show logo** puts a picture from your backgrounds folder in a
     **Corner** (a PNG with a transparent background works best), with
     **Size** and **Opacity**.
   - **Save to:** **Downloads**, **ComfyUI output**
     (`ComfyUI/output/nova_player/videos/`) or **Both**.
5. Click **● Record video**. The song plays and a red **● REC** blinks in the
   corner of the player.
6. Wait for the song to finish. The video file is saved by itself, named
   after the song and the view, for example
   `My Song_halo_20261018-152243.mp4`.

While it records:

- **Only the visualisation is in the video**, at the full size you chose. The
  buttons, meters and drawer are not.
- **The sound is the song itself**, at full volume, even if you turned the
  player down or muted it.
- **It's real time.** A 3-minute song takes 3 minutes.
- **Pausing the song pauses the video.** Press play to carry on.
- **■ Stop & save** finishes early and saves what you have. **Discard** throws
  it away.
- **You can change settings while it records,** and the changes are in the
  video. Playing a [sequence](#8-sequences-record-a-show-then-sit-back) during
  the recording is a great way to make a show without touching anything.
- **Keep the browser tab visible.** If you switch to another tab, the picture
  freezes while the sound carries on.
- The last video can be downloaded again with the **⬇** button.

If the drawer says *only N fps drawn*, your computer can't draw that size fast
enough: pick a smaller size or 30 fps, or use Render faster than real time.

### Render faster than real time

Tick **Render faster than real time** and the button becomes **▶ Render
video**. The player then works through the whole song frame by frame without
playing it:

- **Every frame is drawn**, however heavy the view or big the size: no
  dropped frames, so it's the best quality, especially at 4K or 60 fps.
- **It's usually faster than playing the song** (several times faster on a
  machine with a good graphics card), and the tab doesn't need to be in front.
- The drawer shows progress, the speed and the time left; **Cancel** stops it.
- It makes a **WebM** file (YouTube accepts it).
- The node needs a song: run the workflow first. A recorded sequence that is
  playing when you start is replayed in the render from its beginning.
- It needs a recent Chrome, Edge or the ComfyUI desktop app (it uses the
  browser's built-in video encoder). If your browser can't, the drawer says
  so.

---

## 11. Tips

- **Big screen?** Turn up **Text size** under **Display**.
- **Drawer feels cramped?** Drag its left edge to widen it.
- **Went too far with a slider?** Double-click it to reset it.
- **Want two different looks?** Keep **Edits** on **This node** and style each
  player separately.
- **Node too small after opening the bench strip?** Drag the node taller, or
  close the strip.
- **For a relaxed Halo:** low Spin speed, Softness near 1, Bubble softness near
  1. **For an energetic one:** raise Pulse intensity and Beat pulse, and set
  Motion to Spin + rotate.

---

## 12. If you get stuck

Try these first. They fix most problems:

1. **Hard-refresh the browser** (Ctrl+Shift+R, or Cmd+Shift+R on a Mac).
2. **Restart ComfyUI**, then refresh the browser.
3. **Update the pack** to the latest version.

### Common problems

| What you see | What to do |
|---|---|
| **The node isn't in the menu** | Restart ComfyUI after installing, then refresh the browser. Look under **▶️ Nova Audio** |
| **"PLAY TO ACTIVATE" in the view** | Press play. The moving views need the music running |
| **No sound** | Check the speaker isn't muted (1) and the volume is up (2). Check your browser tab isn't muted |
| **The player is tiny, off-centre or cut off inside the node** | Update the pack and hard-refresh. This was a bug with ComfyUI's Nodes 2.0 and is fixed |
| **A new node has no player in it** | Same as above: update and hard-refresh, then add a fresh node |
| **I can't move or select the node** | Drag it by its **title bar**. Clicks on the player itself control the player. If the node fills the screen, zoom out with the mouse wheel first |
| **Part of the Halo ring doesn't move** | Turn up **Even out** and **High boost** |
| **Halo looks too busy or too bright** | Lower **Intensity** and **Pulse intensity**. Raise **Softness** |
| **My sequence folder isn't in the list** | It must be a folder directly inside `ComfyUI/user/nova_player/sequences/` (not `backgrounds/`), and each frame's name must end in its number, like `00001.png` or `clip_01.png`. Press **↻** |
| **My old sequence in `backgrounds/` disappeared from the list** | Sequences moved to the `sequences` folder (5 Nov 2026). A workflow that already uses it still plays it, but move the folder to `ComfyUI/user/nova_player/sequences/` to pick it again |
| **The animation stutters or skips** | Lower **Playback fps**, or export smaller JPG or WebP frames |
| **The animation stops on one picture** | It reached the last frame with **Loop the sequence** off. Turn loop on, or add more frames |
| **The picture shakes, but doesn't vibrate** | Raise **Shake vibrate** towards 1. It only works when **Bass shake** is above 0 and there is bass in the song |
| **I can't find the saved video** | It goes to your browser's downloads folder, like any download. The **⬇** button in Save as video downloads it again |
| **The video has no sound** | The drawer says *no sound* while recording when the audio couldn't be captured. Press play on the player once, then record again |
| **"Render faster than real time" can't be ticked** | Your browser has no WebCodecs. Use a recent Chrome, Edge or the ComfyUI desktop app |
| **"Offline render needs a song"** | Run the workflow so the player has a file. The demo can't be rendered offline |
| **The video isn't in ComfyUI's output folder** | Set **Save to** to **ComfyUI output** or **Both**, and restart ComfyUI once after updating (it's a new server route). Look in `ComfyUI/output/nova_player/videos/` |
| **The title font looks like the normal one** | That font is not installed on this computer, so the browser used a similar one. Pick another, or install the font and choose **Other (type a name)** |
| **The title shows the file name** | Type your own in **Title**. It only uses the file name when that box is empty |
| **The video is choppy** | Choose a smaller **Size** or **30 fps**, close other heavy tabs, and keep the tab visible while it records |
| **The video won't open on my phone or Mac** | You recorded WebM (Firefox). Record in Chrome or Edge to get MP4 |
| **There's no Background section** | Backgrounds are only on decorative views. Switch to **Halo** or **Ribbon**. If it's still missing, restart ComfyUI |
| **My picture isn't in the list** | Check it's in `ComfyUI/user/nova_player/backgrounds/` or one sub-folder down (the path is shown under the list), ends in .png, .jpg, .webp or .gif, and isn't over 64 MB. Then press **↻** |
| **"This image could not be loaded"** | The file is damaged or not really an image, or it was renamed or deleted. Pick another, or press **↻** |
| **The background list shows an error** | Restart ComfyUI (a full restart, not only a browser refresh) |
| **The ring is hard to see over my picture** | Raise **Darken** and **Blur**, or lower **Saturation** |
| **The picture doesn't pulse** | Raise **Bass zoom pulse** above 0, raise **Bass sensitivity**, and check the music is playing. Songs with little bass pulse less |
| **There's no Sequences section** | Sequences are only on decorative views. Switch to **Halo** or **Ribbon** |
| **Recording or the sequence list shows an error** | Restart ComfyUI (a full restart, not only a browser refresh) |
| **My sequence file isn't in the list** | Check it's in `ComfyUI/user/nova_player/sequences/halo/` and ends in `.json`. Switch to another view and back |
| **"Ignoring N unusable settings"** | Normal for a file from a different version. The rest of the sequence still plays |
| **A sequence stopped by itself** | You changed a setting, which hands control back to you. Or it reached the end with loop off |
| **Nothing was recorded** | Only changes in the **Settings** section are recorded. Colour changes aren't |
| **The recording has long gaps** | Pause the music while you think. Paused time isn't recorded |
| **Text and controls are too small** | **Display → Text size** |
| **I've made a mess of the look** | Click **Reset node** at the bottom of the drawer |
| **The loudness figure seems off** | Without the optional `scipy` package the figure is approximate. Install `scipy` for the exact one |

### Still stuck?

Open an issue here:
<https://github.com/NovaFemme/ComfyUI-NovaAudioPlayer/issues>

It helps a lot if you include:

- your **ComfyUI version**, and whether **Nodes 2.0** is on
- your **browser** and operating system
- a **screenshot** of the node
- what you **did**, what you **expected**, and what **happened**
- any **red text** from the browser console (press F12, open the **Console**
  tab) and from the ComfyUI terminal window
