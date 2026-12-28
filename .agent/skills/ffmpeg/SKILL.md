---
name: ffmpeg
description: Command-line media manipulation tool for cutting, audio extraction, framing, and encoding.
---

# FFmpeg Skill

## When to Use It
- Trimming silences, rough-cutting talking-head footage, and extracting audio for transcription.
- Splitting video into image frames for style analysis and inspecting audio waveforms.
- Final assembly, compositing overlays, audio normalization (loudnorm), and encoding vertical MP4s.

## Key Commands
```bash
# Extract audio as 16kHz mono WAV (ideal for Whisper)
ffmpeg -i input.mp4 -vn -ar 16000 -ac 1 -c:a pcm_s16le audio.wav

# Extract frames for style analysis (e.g., 1 frame per second)
ffmpeg -i input.mp4 -vf "fps=1" frames/frame_%04d.png

# Cut section without re-encoding (fast lossless cut)
ffmpeg -ss 00:00:02 -to 00:00:15 -i input.mp4 -c copy cut.mp4

# Burn subtitles (SRT/ASS) directly into video
ffmpeg -i input.mp4 -vf "subtitles=subs.srt:force_style='FontSize=24,PrimaryColour=&H00FFFFFF&'" -c:a copy output.mp4

# Normalize audio to Shorts/Reels standard (-14 LUFS)
ffmpeg -i input.mp4 -af "loudnorm=I=-14:LRA=7:TP=-1.5" -c:v copy output.mp4
```

## Gotchas & Best Practices
- **Fast vs exact seeking**: Place `-ss` before `-i` for fast keyframe seeking, or after `-i` for frame-accurate cuts (or use re-encoding when cutting talking-head mid-sentence).
- **Aspect ratio**: For vertical talking-head reels, ensure 9:16 aspect ratio (`scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2`).
- **Windows Path Escapes**: When using subtitle filter strings on Windows, escape backslashes and colons (e.g. `subtitles='C\\:/path/to/subs.srt'`).
