# Editorial Style Guide: Kitchen & Talking-Head Shorts

This guide defines the signature visual, auditory, and structural editing rules for talking-head video reels produced in `AI Editor/`. It synthesizes the high-tempo sensory engagement, crisp contrast, and accelerating payoff from culinary shorts with high-retention talking-head pacing.

---

## 1. Canvas & Technical Specs
- **Resolution**: `1080 x 1920` (Vertical 9:16 aspect ratio).
- **Framerate**: `30 fps` (or native source fps).
- **Color Space**: `sRGB / Rec.709`.
- **Target Output Codec**: `H.264 / AAC` (`.mp4`), faststart flag enabled for instant mobile playback.
- **Audio Target**: Integrated loudness `-14.0 LUFS` ($\pm 1.0$), True Peak max `-1.0 dBFS`.

---

## 2. Hook Formula (The First 3 Seconds)
- **Zero Pre-Roll**: The spoken dialogue or action begins at `t = 0.0s`. Any leading silence or breath over `0.1s` is chopped.
- **Immediate Sensory/Claim Hook**:
  - The first sentence must state the core promise, surprising truth, or tangible result within `1.8s`.
  - Start with an immediate visual punch: an initial `1.15x` digital zoom on the speaker or a high-energy kinetic hook graphic.
- **Hook Title Graphic (HyperFrames)**:
  - Appears at `t = 0.15s`, holds until `t = 2.4s`.
  - Max 4 to 5 words, high-contrast badge style.

---

## 3. Pacing & Cut Structure (FFmpeg Timeline)
- **Silence Elimination**:
  - Automatic silence threshold: Any vocal pause $> 0.25\text{s}$ is sliced out cleanly.
  - Sentence gap: Kept strictly between `0.08s` and `0.16s` to preserve continuous forward momentum without sounding unnaturally robotic.
- **Alternating Shot Framing (Digital Jump Cuts)**:
  - **Wide / Normal (`1.0x`)**: Used for contextual setup and full statements (average length `2.0s – 3.0s`).
  - **Punch-In Zoom (`1.14x`)**: Centered on the speaker’s eyes/mouth for emphasis, punchlines, or key instructions (average length `1.2s – 2.0s`).
- **Dynamic Rhythm Progression**:
  - **Intro (0s – 5s)**: Fast cuts (`1.2s – 1.8s` average shot length).
  - **Body (5s – 45s)**: Steady educational flow (`2.0s – 2.8s` average shot length with visual overlays).
  - **Climax & Call to Action (Final 10s)**: Accelerating micro-cuts (`0.8s – 1.4s`) revealing the final result and call-to-action.

---

## 4. Subtitles & Kinetic Typography (Whisper)
- **Display Model**: Word-level kinetic subtitles displaying 2 to 3 words at a time.
- **Positioning**:
  - Center X: `540px` (horizontal center).
  - Center Y: `1360px` (approx. 71% down the frame — safely above Instagram/YouTube Shorts bottom UI and below the face).
- **Typography**:
  - **Font**: `Montserrat ExtraBold` or `Inter ExtraBold` (ALL CAPS).
  - **Size**: `68px` to `76px`.
  - **Letter Spacing**: `1.5px`.
- **Color Palette**:
  - **Base Inactive Word**: `#FFFFFF` (Pure White).
  - **Active Spoken Word Highlight**: `#FFB800` (Warm Golden Saffron) or `#00E5FF` (Electric Cyan).
  - **Outline / Stroke**: `4px` solid `#000000` with subtle drop-shadow (`rgba(0,0,0,0.85)` at `4px 6px` blur `8px`) for 100% legibility on any backdrop.
- **Motion Animation**:
  - Pop-in scale bounce on active word: `0.92x -> 1.08x -> 1.0x` over `0.12s`.

---

## 5. Visual Grade & Palette
- **Contrast & Tone**:
  - Clean commercial grade: $+8\%$ contrast, $+4\%$ black crush for depth.
  - Warmth: $+5\%$ warm color temperature boost for inviting skin tones and appetizing visuals.
- **Brand Hex Palette**:
  - **Deep Obsidian (Plate/Shadows)**: `#121518`
  - **Warm Golden Saffron (Primary Accent)**: `#FFB800`
  - **Fresh Mint / Positive (Secondary Accent)**: `#10B981`
  - **Flame Red (Warning / Stop Point)**: `#EF4444`
  - **Crisp Neutral (Text / Surface)**: `#FFFFFF` / `#F8F9FA`

---

## 6. Graphics & Motion Badges (HyperFrames)
- **Step Badges / Lower Thirds**:
  - Pill-shaped badges (e.g., `STEP 01: THE SECRET RATIO`) appearing at the top-left or mid-screen.
  - Background: Semi-transparent dark blur `rgba(18, 21, 24, 0.85)` with a `2px` border in `#FFB800`.
- **Entrance / Exit**:
  - GSAP / CSS slide-and-fade entrance (`0.25s` ease-out), hold for `2.0s – 3.0s`, slide-out (`0.2s`).

---

## 7. Audio Mixing Rules
- **Dialogue Track (Host Voice)**:
  - High-pass filter at `80 Hz` to remove low rumble.
  - Mild compression with fast attack (`5ms`) and moderate release (`50ms`) for consistent presence.
  - Dialogue normalized to `-14.0 LUFS`.
- **Music Track**:
  - Genre: Modern upbeat instrumental lo-fi / melodic groove.
  - Volume ducking: Set to `-24 dB` relative to dialogue while speaking, swelling to `-17 dB` during visual b-roll gaps.
- **Audio Cuts**:
  - `15ms` micro-crossfades on all audio splice points to guarantee zero click/pop artifacts.
