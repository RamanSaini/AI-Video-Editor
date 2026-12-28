---
name: whisper
description: Speech recognition and subtitle transcription engine (using faster-whisper).
---

# Whisper Skill

## When to Use It
- Transcribing speech from talking-head videos and downloaded reference reels.
- Generating word-level and segment-level timestamps for kinetic, word-by-word animated subtitles.
- Exporting SRT, VTT, and JSON transcript formats.

## Key Usage
```python
# Word-level timestamp extraction with faster-whisper
from faster_whisper import WhisperModel

model = WhisperModel("base", device="auto", compute_type="auto")
segments, info = model.transcribe("audio.wav", word_timestamps=True)

for segment in segments:
    print(f"[{segment.start:.2f}s -> {segment.end:.2f}s] {segment.text}")
    for word in segment.words:
        print(f"  {word.start:.2f}s - {word.end:.2f}s: {word.word}")
```

## Gotchas & Best Practices
- **Word Timestamps**: Always pass `word_timestamps=True` when generating data for reels/shorts animated captions.
- **Model Size vs Speed**: For quick drafts and short reels, `base` or `small` is lightning fast. Use `medium` or `large-v3` only if the speaker has strong accents or technical vocabulary.
- **VAD Filter**: Pass `vad_filter=True` in `transcribe()` to automatically filter out silent gaps and background noise.
