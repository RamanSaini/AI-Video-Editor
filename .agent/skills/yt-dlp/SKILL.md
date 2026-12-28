---
name: yt-dlp
description: Media downloader for saving reference videos and reels from YouTube, Instagram, and TikTok.
---

# yt-dlp Skill

## When to Use It
- Downloading reference reels, shorts, and TikTok videos into `AI Editor/references/`.
- Extracting metadata, audio, and highest-resolution vertical video streams.

## Key Commands
```bash
# Download best vertical MP4 video with audio into references directory
yt-dlp -f "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/best" -P "AI Editor/references" -o "%(title)s.%(ext)s" "<URL>"

# Download and extract audio directly (e.g. for music/voice analysis)
yt-dlp -x --audio-format mp3 -P "AI Editor/references" "<URL>"

# Inspect available formats
yt-dlp -F "<URL>"
```

## Gotchas & Best Practices
- **Instagram / TikTok URLs**: Always quote URLs to avoid shell parsing issues with `?` or `&`.
- **Output paths**: Use `-P "AI Editor/references"` so all reference downloads are saved to the dedicated folder.
- **Merge tools**: Ensure FFmpeg is accessible on PATH so yt-dlp can merge separate video and audio streams seamlessly.
