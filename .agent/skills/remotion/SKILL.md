---
name: remotion
description: Programmatic video editing and composition framework using React.
---

# Remotion Skill

## When to Use It
- Assembling full talking-head shorts and reels timeline with React components.
- Layering background video, talking-head cuts, captions, animations, and sound effects.
- Rendering pixel-perfect 1080x1920 (9:16) vertical videos deterministically.

## Key Commands
```bash
# Preview studio in browser
npx remotion studio

# Render a composition to MP4
npx remotion render <CompositionId> <output-file.mp4> --props='{"key":"value"}'

# Render still image / thumbnail
npx remotion still <CompositionId> <output-image.png>

# List compositions
npx remotion compositions
```

## Gotchas & Best Practices
- **Version alignment**: Ensure `remotion` and `@remotion/cli` (and any other `@remotion/*` packages) share the exact same version without carets (`^`) in `package.json`.
- **Vertical shorts**: Default compositions should target `width: 1080, height: 1920, fps: 30` or `60`.
- **Asset paths**: Use `staticFile()` from `remotion` for local assets placed inside the `public/` directory, or absolute file URLs.
- **Async rendering**: Heavy compositions can be rendered frame by frame; ensure audio and video codecs match YouTube/Instagram requirements (`h264`, `aac`).
