---
name: hyperframes
description: HTML/CSS/JS motion graphics and animation renderer for videos.
---

# HyperFrames Skill

## When to Use It
- Creating dynamic motion graphics: lower-thirds, kinetic typography, callouts, titles, stat count-ups, charts, and animated UI badges.
- Rendering deterministic transparent alpha or green-screen overlays (using HTML5/CSS/GSAP) into MP4 or ProRes for layering over talking-head footage.

## Key Commands
```bash
# Initialize a new template/project
npx hyperframes init <project-name>

# Start local browser preview studio
npx hyperframes preview

# Render composition to video
npx hyperframes render

# Render with custom output or dimensions
npx hyperframes render --output done/graphic.mp4
```

## Gotchas & Best Practices
- **Timing via data attributes**: Define animation start and duration directly in HTML elements using `data-start="<seconds>"` and `data-duration="<seconds>"`.
- **Animation engines**: Supports GSAP, CSS Keyframes, Web Animations API, Lottie, and Three.js out of the box.
- **Node & FFmpeg requirement**: Requires Node.js >= 22 and FFmpeg in PATH to capture frames and encode video.
- **Agent-friendly**: Because it's plain HTML/CSS/JS, LLMs can craft and tweak layouts reliably without React hook or state cycle pitfalls.
