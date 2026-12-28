import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const __pipelineDir = path.dirname(fileURLToPath(import.meta.url));

export function resolveYtDlpBin() {
  const localBin = path.join(__pipelineDir, "bin", process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
  return fs.existsSync(localBin) ? localBin : "yt-dlp";
}

export function slugify(text) {
  return String(text || "kitchen-video")
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "kitchen-video";
}

export async function probeMedia(filePath) {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration,size:stream=index,codec_type,codec_name,width,height,r_frame_rate,channels,sample_rate:stream_tags=rotate:stream_side_data=rotation",
    "-of", "json",
    filePath
  ]);
  const info = JSON.parse(stdout);
  const vStream = (info.streams || []).find((s) => s.codec_type === "video");
  const aStream = (info.streams || []).find((s) => s.codec_type === "audio");

  let w = vStream?.width || 1080;
  let h = vStream?.height || 1920;
  const rotTag = Number(vStream?.tags?.rotate || 0);
  const sideRot = Number(vStream?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation || 0);
  const rot = Math.abs(rotTag || sideRot);
  if (rot === 90 || rot === 270) {
    [w, h] = [h, w];
  }

  return {
    duration: parseFloat(info.format?.duration || "0"),
    size: Number(info.format?.size || 0),
    width: w,
    height: h,
    orientation: w >= h ? "16:9" : "9:16",
    fps: vStream?.r_frame_rate || "30/1",
    videoCodec: vStream?.codec_name || "unknown",
    hasAudio: Boolean(aStream),
    audioCodec: aStream?.codec_name || null
  };
}

export async function importFromYouTube(url, destDir, onProgress = () => {}) {
  fs.mkdirSync(destDir, { recursive: true });
  const ytDlpBin = resolveYtDlpBin();
  return new Promise((resolve, reject) => {
    const outTemplate = path.join(destDir, "%(title).60B [%(id)s].%(ext)s");
    const args = [
      "--js-runtimes", "node",
      "--restrict-filenames",
      "-f", "bv*[ext=mp4]+ba[ext=m4a]/bv*+ba/b",
      "--merge-output-format", "mp4",
      "--newline",
      "--no-playlist",
      "-o", outTemplate,
      url
    ];

    const proc = spawn(ytDlpBin, args, { windowsHide: true });
    let lastLine = "";
    let finalFile = null;
    const stderrBuf = [];

    const parseLine = (line) => {
      const m = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
      if (m) onProgress(Math.min(95, Math.round(parseFloat(m[1]))), line.trim());
      const destMatch = line.match(/\[(?:Merger|download)\]\s+(?:Merging formats into|Destination:)\s+"?(.+?\.mp4)"?$/i);
      if (destMatch) finalFile = destMatch[1].replace(/^"|"$/g, "");
      if (line.includes("has already been downloaded")) {
        const already = line.match(/\[download\]\s+(.+?\.mp4)\s+has already been downloaded/i);
        if (already) finalFile = already[1];
      }
      lastLine = line;
    };

    proc.stdout.on("data", (chunk) => {
      for (const l of chunk.toString("utf8").split(/\r?\n/)) {
        if (l.trim()) parseLine(l.trim());
      }
    });
    proc.stderr.on("data", (chunk) => {
      const s = chunk.toString("utf8");
      stderrBuf.push(s);
      for (const l of s.split(/\r?\n/)) {
        if (l.trim()) parseLine(l.trim());
      }
    });

    proc.on("error", (err) => reject(new Error(`Failed to run yt-dlp: ${err.message}`)));
    proc.on("close", (code) => {
      if (code !== 0) {
        return reject(new Error(`yt-dlp failed (exit ${code}): ${stderrBuf.join("").slice(-500) || lastLine}`));
      }
      if (!finalFile || !fs.existsSync(finalFile)) {
        const mp4s = fs.readdirSync(destDir)
          .filter((f) => f.toLowerCase().endsWith(".mp4"))
          .map((f) => ({ f: path.join(destDir, f), mtime: fs.statSync(path.join(destDir, f)).mtimeMs }))
          .sort((a, b) => b.mtime - a.mtime);
        finalFile = mp4s[0]?.f || null;
      }
      if (!finalFile) return reject(new Error("yt-dlp completed but output MP4 was not found."));
      onProgress(100, `Imported ${path.basename(finalFile)}`);
      resolve(finalFile);
    });
  });
}

async function detectAudioRms(filePath) {
  try {
    const { stderr } = await execFileAsync("ffmpeg", [
      "-t", "20",
      "-i", filePath,
      "-vn",
      "-af", "astats=metadata=0:reset=0",
      "-f", "null", "-"
    ], { maxBuffer: 4 * 1024 * 1024 });
    const matches = [...stderr.matchAll(/RMS level dB:\s*(-?\d+(?:\.\d+)?)/g)];
    if (matches.length > 0) {
      return Number(matches[matches.length - 1][1]);
    }
  } catch {
    // ignore
  }
  return -35;
}

export async function analyzeProject({ projectName, clipPaths, workBaseDir, geminiApiKey = "" }, onProgress = () => {}) {
  const sortedClips = [...clipPaths].sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
  const thumbsDir = path.join(workBaseDir, slugify(projectName), "thumbs");
  fs.mkdirSync(thumbsDir, { recursive: true });

  const analyzed = [];
  const total = sortedClips.length;

  for (let idx = 0; idx < sortedClips.length; idx++) {
    const clipPath = sortedClips[idx];
    const name = path.basename(clipPath);
    onProgress(Math.round((idx / total) * 60), `Probing ${name}...`);

    const meta = await probeMedia(clipPath);
    const rmsDb = meta.hasAudio ? await detectAudioRms(clipPath) : -90;

    // Sample frames (6 for single long clip, 3 for multi-clip)
    const sampleCount = total === 1 ? 8 : 3;
    const samples = [];
    for (let s = 0; s < sampleCount; s++) {
      const t = Number(Math.min(Math.max(0.5, meta.duration - 0.5), ((s + 0.5) / sampleCount) * meta.duration).toFixed(1));
      const thumbName = `clip${idx + 1}_t${String(t).replace(".", "_")}.jpg`;
      const thumbPath = path.join(thumbsDir, thumbName);
      const scaleFilter = meta.orientation === "16:9" ? "scale=480:270" : "scale=270:480";
      await execFileAsync("ffmpeg", [
        "-y", "-ss", String(t), "-i", clipPath, "-frames:v", "1", "-update", "1", "-vf", scaleFilter, "-q:v", "3", thumbPath
      ]);
      samples.push({
        time: t,
        thumbPath,
        thumbRel: `/media/work/${slugify(projectName)}/thumbs/${thumbName}`
      });
    }

    analyzed.push({
      index: idx,
      fileName: name,
      filePath: clipPath,
      ...meta,
      rmsDb,
      samples
    });
  }

  onProgress(70, "Building scene sequence & edit plan...");

  // Build smart default dish & steps from folder/file name
  const cleanTitle = projectName
    .replace(/[_-]+/g, " ")
    .replace(/\b\d{8}\b/g, "")
    .trim()
    .toUpperCase() || "HOME KITCHEN RECIPE";

  let aiSuggestions = {
    dishTitle: cleanTitle,
    hookSub: "EASY HOME RECIPE • QUICK & CRISPY",
    ctaTitle: "CRISPY & DELICIOUS!",
    ctaSub: "SAVE & TRY THIS RECIPE",
    steps: analyzed.map((c, i) => ({
      clipIndex: i,
      tag: `STEP 0${i + 1}`,
      label: total === 1 ? "PREPARE & COOK" : (i === 0 ? "PREPARE BASE" : i === analyzed.length - 1 ? "SERVE & ENJOY" : `COOK STAGE ${i + 1}`)
    })),
    seoTitle: `${cleanTitle} Recipe 🔥 Easy Homemade Dish #shorts`,
    seoDescription: `Quick & delicious ${cleanTitle.toLowerCase()} made fresh at home! Save this recipe to try next.\n\n#recipe #homemade #cooking #shorts #youtubeshorts`,
    seoTags: `${cleanTitle.toLowerCase()}, homemade recipe, quick breakfast, indian recipe, easy cooking, shorts, youtube shorts`,
    bestThumbClip: Math.max(0, analyzed.length - 1),
    bestThumbTime: analyzed[analyzed.length - 1]?.samples?.[1]?.time || analyzed[analyzed.length - 1]?.samples?.[0]?.time || 2.0,
    aiUsed: false
  };

  if (geminiApiKey) {
    onProgress(80, "Running Gemini AI scene & SEO analysis...");
    try {
      const aiRes = await runGeminiSceneAnalysis(geminiApiKey, projectName, analyzed);
      if (aiRes) aiSuggestions = { ...aiSuggestions, ...aiRes, aiUsed: true };
    } catch (err) {
      aiSuggestions.aiWarning = `Gemini analysis skipped: ${err.message}`;
    }
  }

  onProgress(100, "Analysis complete.");
  return {
    projectName,
    clips: analyzed,
    plan: aiSuggestions
  };
}

async function runGeminiSceneAnalysis(apiKey, projectName, analyzedClips) {
  const parts = [];
  const summaryLines = analyzedClips.map((c, i) =>
    `Clip ${i}: "${c.fileName}" (${c.duration.toFixed(1)}s, ${c.orientation}). Sample timestamps: ${c.samples.map((s) => `${s.time}s`).join(", ")}`
  ).join("\n");

  parts.push({
    text: `You are an expert culinary video editor. Analyze these sampled frames from project "${projectName}":\n${summaryLines}\n\nReturn ONLY valid JSON with these exact keys:\n{\n  "dishTitle": "SHORT UPPERCASE TITLE MAX 4 WORDS",\n  "hookSub": "MAX 5 WORDS UPPERCASE SUBTITLE",\n  "ctaTitle": "SHORT CLIMAX TEXT MAX 4 WORDS",\n  "ctaSub": "SAVE & TRY THIS RECIPE",\n  "steps": [ { "clipIndex": 0, "tag": "STEP 01", "label": "MAX 4 WORDS UPPERCASE" } ],\n  "seoTitle": "High-CTR YouTube Shorts title with #shorts (max 85 chars)",\n  "seoDescription": "Engaging 2-3 sentence description + bullet ingredients observed visually + hashtags",\n  "seoTags": "comma, separated, seo, tags",\n  "bestThumbClip": 0,\n  "bestThumbTime": 5.0\n}`
  });

  // Attach up to 8 representative thumbnails
  const flatThumbs = [];
  for (const c of analyzedClips) {
    for (const s of c.samples) {
      flatThumbs.push({ clipIndex: c.index, ...s });
    }
  }
  for (const item of flatThumbs.slice(0, 8)) {
    const b64 = fs.readFileSync(item.thumbPath).toString("base64");
    parts.push({ text: `[Clip ${item.clipIndex} @ ${item.time}s]` });
    parts.push({ inline_data: { mime_type: "image/jpeg", data: b64 } });
  }

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.4 }
      })
    }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
  const txt = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!txt) return null;
  return JSON.parse(txt);
}

// ---------- ASS Vector Overlays ----------
function toAssTime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${h}:${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
}

function roundedRectPath(w, h, r) {
  const k = Math.round(r * 0.55228);
  return [
    `m ${r} 0`,
    `l ${w - r} 0`,
    `b ${w - r + k} 0 ${w} ${r - k} ${w} ${r}`,
    `l ${w} ${h - r}`,
    `b ${w} ${h - r + k} ${w - r + k} ${h} ${w - r} ${h}`,
    `l ${r} ${h}`,
    `b ${r - k} ${h} 0 ${h - r + k} 0 ${h - r}`,
    `l 0 ${r}`,
    `b 0 ${r - k} ${r - k} 0 ${r} 0`,
  ].join(" ");
}

function buildAssHeader(playW = 1080, playH = 1920) {
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${playW}
PlayResY: ${playH}
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Vector,Arial,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: HeroTitle,Segoe UI,44,&H00FFFFFF,&H00FFFFFF,&H00181512,&H90000000,1,0,0,0,100,100,2,0,1,0,0,5,0,0,0,1
Style: HeroSub,Segoe UI,27,&H0000B8FF,&H0000B8FF,&H00181512,&H90000000,1,0,0,0,100,100,1.5,0,1,0,0,5,0,0,0,1
Style: StepNum,Segoe UI,24,&H00181512,&H00181512,&H00000000,&H00000000,1,0,0,0,100,100,1,0,1,0,0,5,0,0,0,1
Style: StepLabel,Segoe UI,31,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,1,0,0,0,100,100,1.2,0,1,0,0,4,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
}

function buildProgressBarEvents(totalDur, playW = 1080) {
  const s = toAssTime(0);
  const e = toAssTime(totalDur);
  const durMs = Math.round(totalDur * 1000);
  const barW = playW - 120;
  const barY = playW > 1200 ? 44 : 94;
  return [
    `Dialogue: 3,${s},${e},Vector,,0,0,0,,{\\an7\\pos(60,${barY})\\1c&H181512&\\1a&H60&\\bord0\\shad0\\p1}m 0 0 l ${barW} 0 l ${barW} 8 l 0 8{\\p0}`,
    `Dialogue: 4,${s},${e},Vector,,0,0,0,,{\\an7\\pos(60,${barY})\\1c&H00B8FF&\\1a&H00&\\bord0\\shad0\\fscx1\\t(0,${durMs},\\fscx100)\\p1}m 0 0 l ${barW} 0 l ${barW} 8 l 0 8{\\p0}`
  ];
}

function buildHeroEvents(start, end, title, sub, accentAss, playW = 1080) {
  const s = toAssTime(start);
  const e = toAssTime(end);
  const w = Math.min(920, playW - 160), h = 148, r = 34;
  const x = (playW - w) / 2;
  const y = playW > 1200 ? 74 : 145;
  const rect = roundedRectPath(w, h, r);
  return [
    `Dialogue: 0,${s},${e},Vector,,0,0,0,,{\\an7\\pos(${x},${y})\\fad(150,140)\\1c&H181512&\\1a&H14&\\3c${accentAss}\\3a&H00&\\bord4\\shad8\\4c&H000000&\\4a&H60&\\p1}${rect}{\\p0}`,
    `Dialogue: 2,${s},${e},HeroTitle,,0,0,0,,{\\an5\\pos(${playW / 2},${y + 52})\\fad(150,140)}${title}`,
    `Dialogue: 2,${s},${e},HeroSub,,0,0,0,,{\\an5\\pos(${playW / 2},${y + 104})\\1c${accentAss}\\fad(150,140)}${sub}`
  ];
}

function buildBadgeEvents(start, end, tagText, labelText, playW = 1080) {
  const s = toAssTime(start);
  const e = toAssTime(end);
  const tagW = Math.max(152, 44 + tagText.length * 14);
  const pillW = Math.min(playW - 100, Math.max(660, tagW + 90 + labelText.length * 21));
  const pillH = 92;
  const x = Math.round((playW - pillW) / 2);
  const y = playW > 1200 ? 78 : 152;
  const tagH = 52;
  const tagX = x + 22;
  const tagY = y + (pillH - tagH) / 2;
  const textX = tagX + tagW + 24;
  const textY = y + pillH / 2;
  const outerRect = roundedRectPath(pillW, pillH, 46);
  const tagRect = roundedRectPath(tagW, tagH, 26);
  return [
    `Dialogue: 0,${s},${e},Vector,,0,0,0,,{\\an7\\move(${x},${y - 14},${x},${y},0,180)\\fad(150,140)\\1c&H181512&\\1a&H16&\\3c&H00B8FF&\\3a&H00&\\bord3.5\\shad6\\4c&H000000&\\4a&H68&\\p1}${outerRect}{\\p0}`,
    `Dialogue: 1,${s},${e},Vector,,0,0,0,,{\\an7\\move(${tagX},${tagY - 14},${tagX},${tagY},0,180)\\fad(150,140)\\1c&H00B8FF&\\1a&H00&\\bord0\\shad0\\p1}${tagRect}{\\p0}`,
    `Dialogue: 2,${s},${e},StepNum,,0,0,0,,{\\an5\\move(${tagX + tagW / 2},${y + pillH / 2 - 14},${tagX + tagW / 2},${y + pillH / 2},0,180)\\fad(150,140)}${tagText}`,
    `Dialogue: 2,${s},${e},StepLabel,,0,0,0,,{\\an4\\move(${textX},${textY - 14},${textX},${textY},0,180)\\fad(150,140)}${labelText}`
  ];
}

function buildZoompanFilter(motion, estOutFrames, outW, outH) {
  const N = Math.max(15, estOutFrames - 1);
  let zExpr, xExpr, yExpr;
  switch (motion) {
    case "zoom_in":
      zExpr = `1.02+0.16*min(on/${N},1)`;
      xExpr = `iw/2-(iw/zoom/2)`;
      yExpr = `ih/2-(ih/zoom/2)`;
      break;
    case "zoom_out":
      zExpr = `1.20-0.18*min(on/${N},1)`;
      xExpr = `iw/2-(iw/zoom/2)`;
      yExpr = `ih/2-(ih/zoom/2)`;
      break;
    case "punch_zoom":
      zExpr = `if(lt(on,7),1.22-0.14*(on/7),1.08+0.08*min((on-7)/${Math.max(10, N - 7)},1))`;
      xExpr = `iw/2-(iw/zoom/2)`;
      yExpr = `ih/2-(ih/zoom/2)`;
      break;
    case "pan_lr":
      zExpr = `1.12`;
      xExpr = `(iw-iw/zoom)*(0.20+0.60*min(on/${N},1))`;
      yExpr = `ih/2-(ih/zoom/2)`;
      break;
    case "pan_rl":
      zExpr = `1.12`;
      xExpr = `(iw-iw/zoom)*(0.80-0.60*min(on/${N},1))`;
      yExpr = `ih/2-(ih/zoom/2)`;
      break;
    default:
      zExpr = `1.02+0.12*min(on/${N},1)`;
      xExpr = `iw/2-(iw/zoom/2)`;
      yExpr = `ih/2-(ih/zoom/2)`;
  }
  return `zoompan=z='${zExpr}':x='${xExpr}':y='${yExpr}':d=1:s=${outW}x${outH}:fps=30`;
}

function buildAutoTakes(clips, steps, variant, enableSpeedRamps = true) {
  const motions = ["zoom_in", "zoom_out", "pan_lr", "punch_zoom", "pan_rl"];
  const takes = [];

  if (variant === "short_12s") {
    // Rapid ~1s beat cuts across clips
    const targetCount = Math.min(10, Math.max(6, clips.length * 2));
    for (let i = 0; i < targetCount; i++) {
      const c = clips[i % clips.length];
      const slot = Math.floor(i / clips.length);
      const t = Math.max(0.5, Math.min(c.duration - 2.0, ((slot + 0.5) / Math.ceil(targetCount / clips.length)) * c.duration));
      const isLast = i === targetCount - 1;
      const isHook = i === 0;
      const useFast = enableSpeedRamps && !isHook && !isLast && i % 3 === 1 && c.duration > t + 3.5;
      const useSlow = enableSpeedRamps && (isHook || isLast);
      takes.push({
        clip: c,
        start: Number(t.toFixed(1)),
        srcDur: useFast ? 3.0 : (useSlow ? 0.9 : 1.1),
        speed: useFast ? 2.5 : (useSlow ? 0.65 : 1.0),
        motion: isHook || isLast ? "punch_zoom" : motions[i % motions.length],
        badge: isHook ? "hook" : (isLast ? "climax" : "mid")
      });
    }
    // Put last clip's hero shot at the very front as hook if multi-clip
    if (clips.length > 1) {
      const lastClip = clips[clips.length - 1];
      takes[0].clip = lastClip;
      takes[0].start = Number(Math.max(1.0, lastClip.duration * 0.25).toFixed(1));
    }
    return takes;
  }

  // Long (~55-75s) or Medium Short (~22-30s)
  const samplesPerClip = variant === "long" ? (clips.length === 1 ? 12 : 4) : (clips.length === 1 ? 8 : 2);
  const lastClip = clips[clips.length - 1];
  // Add immediate climax hook
  takes.push({
    clip: lastClip,
    start: Number(Math.max(1.0, lastClip.duration * 0.3).toFixed(1)),
    srcDur: variant === "long" ? 1.5 : 1.3,
    speed: enableSpeedRamps ? 0.65 : 1.0,
    motion: "punch_zoom",
    badge: "hook"
  });

  let idxCounter = 0;
  for (let ci = 0; ci < clips.length; ci++) {
    const c = clips[ci];
    const stepDef = steps.find((s) => s.clipIndex === ci) || { tag: `STEP 0${ci + 1}`, label: "PREPARE & COOK" };
    const badgeKey = `step_${ci}`;
    for (let s = 0; s < samplesPerClip; s++) {
      const frac = (s + 0.3) / samplesPerClip;
      const start = Number(Math.max(0.5, Math.min(c.duration - 3.0, frac * c.duration)).toFixed(1));
      const canFast = enableSpeedRamps && s === Math.floor(samplesPerClip / 2) && c.duration > start + 6.5;
      const canSlow = enableSpeedRamps && ci === clips.length - 1 && s === samplesPerClip - 1;
      takes.push({
        clip: c,
        start,
        srcDur: canFast ? 6.0 : (canSlow ? 1.6 : (variant === "long" ? 2.2 : 1.8)),
        speed: canFast ? 2.6 : (canSlow ? 0.65 : 1.0),
        motion: motions[idxCounter % motions.length],
        badge: ci === clips.length - 1 ? "climax" : badgeKey,
        stepDef
      });
      idxCounter++;
    }
  }
  return takes;
}

export async function renderProjectSuite(config, onProgress = () => {}) {
  const {
    projectName,
    clips,
    plan,
    variants = ["long", "short_12s", "short_26s"],
    longOrientation = "auto", // "auto" | "9:16" | "16:9"
    enableZooms = true,
    enableSpeedRamps = true,
    audioMode = "mute", // "mute" | "clean_voice" | "music"
    musicPath = null,
    workBaseDir,
    doneBaseDir
  } = config;

  const slug = slugify(plan.dishTitle || projectName);
  const projWork = path.join(workBaseDir, slugify(projectName), "render");
  const projDone = path.join(doneBaseDir, slugify(projectName));
  const cacheDir = path.join(projWork, "cache");
  fs.mkdirSync(projWork, { recursive: true });
  fs.mkdirSync(projDone, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });

  const outputs = [];
  const totalVariants = variants.length + 1; // +1 for thumbnail

  for (let vi = 0; vi < variants.length; vi++) {
    const variant = variants[vi];
    const isLong = variant === "long";
    const firstOrientation = clips[0]?.orientation || "9:16";
    const targetOrient = isLong
      ? (longOrientation === "auto" ? firstOrientation : longOrientation)
      : "9:16";
    const outW = targetOrient === "16:9" ? 1920 : 1080;
    const outH = targetOrient === "16:9" ? 1080 : 1920;
    const preW = targetOrient === "16:9" ? 2880 : 1620;
    const preH = targetOrient === "16:9" ? 1620 : 2880;

    const takes = buildAutoTakes(clips, plan.steps || [], variant, enableSpeedRamps);
    const keepVoice = audioMode === "clean_voice";

    const concatEntries = [];
    const timelineTakes = [];
    let cursor = 0;

    for (let ti = 0; ti < takes.length; ti++) {
      const t = takes[ti];
      const basePct = Math.round(((vi + ti / takes.length) / totalVariants) * 100);
      onProgress(basePct, `[${variant}] Processing take ${ti + 1}/${takes.length}...`);

      const outTake = path.join(
        cacheDir,
        `${variant}_${targetOrient}_${t.clip.index}_${t.start}_${t.srcDur}_sp${t.speed}_${t.motion}_${keepVoice ? "a" : "v"}.mp4`
      );

      if (!fs.existsSync(outTake) || fs.statSync(outTake).size < 10000) {
        const effSpeed = keepVoice ? 1.0 : t.speed; // Keep voice takes at 1.0x for natural audio
        const effSrcDur = keepVoice ? Math.min(t.clip.duration - t.start, t.srcDur / t.speed) : t.srcDur;
        const estOutDur = effSrcDur / effSpeed;
        const estFrames = Math.max(15, Math.round(estOutDur * 30));

        const vfParts = [];
        // Handle aspect ratio conversion before zoompan
        if (t.clip.orientation === "16:9" && targetOrient === "9:16") {
          vfParts.push("crop=ih*9/16:ih:(iw-ih*9/16)/2:0");
        } else if (t.clip.orientation === "9:16" && targetOrient === "16:9") {
          vfParts.push(`scale=${outW}:${outH}:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2`);
        }

        if (effSpeed !== 1.0) {
          const ptsExpr = effSpeed > 1.0 ? `PTS/${effSpeed}` : `${(1 / effSpeed).toFixed(3)}*PTS`;
          vfParts.push(`setpts=${ptsExpr}`);
        }
        vfParts.push("fps=30");

        if (enableZooms) {
          vfParts.push(`scale=${preW}:${preH}:flags=bilinear`);
          vfParts.push(buildZoompanFilter(t.motion, estFrames, outW, outH));
        } else {
          vfParts.push(`scale=${outW}:${outH}:flags=lanczos`);
        }

        vfParts.push(
          "eq=contrast=1.10:brightness=-0.015:saturation=1.12",
          "colorbalance=rs=0.04:gs=0.01:bs=-0.04",
          "vignette=PI/6",
          "setsar=1",
          "format=yuv420p"
        );

        const ffArgs = [
          "-y",
          "-ss", String(t.start),
          "-t", String(effSrcDur.toFixed(2)),
          "-i", t.clip.filePath,
          "-vf", vfParts.join(","),
          "-c:v", "libx264", "-preset", "fast", "-crf", "17"
        ];
        if (keepVoice && t.clip.hasAudio) {
          ffArgs.push("-af", "aresample=48000,highpass=f=80,acompressor=threshold=-20dB:ratio=3:attack=5:release=50", "-c:a", "aac", "-b:a", "192k");
        } else {
          ffArgs.push("-an");
        }
        ffArgs.push(outTake);
        await execFileAsync("ffmpeg", ffArgs);
      }

      const meta = await probeMedia(outTake);
      timelineTakes.push({ ...t, startAt: cursor, endAt: cursor + meta.duration });
      cursor += meta.duration;
      concatEntries.push(`file '${outTake.replace(/\\/g, "/")}'`);
    }

    const concatPath = path.join(projWork, `${variant}_concat.txt`);
    fs.writeFileSync(concatPath, concatEntries.join("\n"), "utf8");
    const roughPath = path.join(projWork, `${variant}_rough.mp4`);
    await execFileAsync("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", concatPath, "-c", "copy", roughPath]);

    const roughMeta = await probeMedia(roughPath);
    const roughDur = roughMeta.duration;

    // Build ASS badges & progress bar
    const events = [...buildProgressBarEvents(roughDur, outW)];
    const groups = [];
    let cur = null;
    for (const tt of timelineTakes) {
      if (!cur || cur.badge !== tt.badge) {
        if (cur) groups.push(cur);
        cur = { badge: tt.badge, stepDef: tt.stepDef, start: tt.startAt, end: tt.endAt };
      } else {
        cur.end = tt.endAt;
      }
    }
    if (cur) groups.push(cur);

    for (const g of groups) {
      const gs = Math.max(0.06, g.start + 0.06);
      const ge = Math.min(roughDur - 0.06, g.end - 0.06);
      if (ge <= gs + 0.2) continue;
      if (g.badge === "hook") {
        events.push(...buildHeroEvents(gs, ge, plan.dishTitle, plan.hookSub, "&H0000B8FF&", outW));
      } else if (g.badge === "climax") {
        events.push(...buildHeroEvents(gs, ge, plan.ctaTitle, plan.ctaSub, "&H0081B910&", outW));
      } else if (g.badge === "mid") {
        events.push(...buildBadgeEvents(gs, ge, "QUICK PREP", "MIX • COOK • SERVE", outW));
      } else if (g.stepDef) {
        events.push(...buildBadgeEvents(gs, ge, g.stepDef.tag, g.stepDef.label, outW));
      }
    }

    const assPath = path.join(projWork, `${variant}_overlays.ass`);
    fs.writeFileSync(assPath, buildAssHeader(outW, outH) + events.join("\n") + "\n", "utf8");
    const relAss = path.relative(process.cwd(), assPath).replace(/\\/g, "/").replace(/^([A-Za-z]):/, "$1\\:");

    const fileLabel = variant === "long" ? `${slug}-Long.mp4` : `${slug}-${variant}.mp4`;
    const finalOut = path.join(projDone, fileLabel);

    onProgress(Math.round(((vi + 0.85) / totalVariants) * 100), `[${variant}] Encoding final MP4...`);

    const finalArgs = ["-y", "-i", roughPath];
    let audioMapArgs = [];
    if (audioMode === "music" && musicPath && fs.existsSync(musicPath)) {
      finalArgs.push("-stream_loop", "-1", "-i", musicPath);
      const fadeOutStart = Math.max(0.5, roughDur - 1.2).toFixed(2);
      audioMapArgs = [
        "-map", "0:v:0", "-map", "1:a:0",
        "-af", `afade=t=in:st=0:d=0.4,afade=t=out:st=${fadeOutStart}:d=1.2,loudnorm=I=-14:LRA=7:TP=-1.5`,
        "-shortest"
      ];
    } else if (keepVoice && roughMeta.hasAudio) {
      audioMapArgs = [
        "-map", "0:v:0", "-map", "0:a:0",
        "-af", "loudnorm=I=-14:LRA=7:TP=-1.5"
      ];
    } else {
      finalArgs.push("-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo");
      audioMapArgs = ["-map", "0:v:0", "-map", "1:a:0", "-shortest"];
    }

    await execFileAsync("ffmpeg", [
      ...finalArgs,
      "-vf", `ass=${relAss},setsar=1`,
      ...audioMapArgs,
      "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-b:a", "192k",
      "-movflags", "+faststart",
      finalOut
    ]);

    const finalMeta = await probeMedia(finalOut);
    outputs.push({
      variant,
      fileName: fileLabel,
      filePath: finalOut,
      url: `/media/done/${encodeURIComponent(slugify(projectName))}/${encodeURIComponent(fileLabel)}`,
      ...finalMeta
    });
  }

  // Generate Cover Thumbnail (1080x1920)
  onProgress(92, "Generating custom cover thumbnail...");
  const thumbClip = clips[Math.min(clips.length - 1, Number(plan.bestThumbClip ?? clips.length - 1))];
  const thumbTime = Math.min(Math.max(0.5, thumbClip.duration - 0.5), Number(plan.bestThumbTime ?? thumbClip.duration * 0.5));
  const thumbBase = path.join(projWork, "thumb_base.jpg");
  const thumbAssPath = path.join(projWork, "thumb.ass");
  const thumbOut = path.join(projDone, `${slug}-Thumbnail.jpg`);

  const thumbVf = thumbClip.orientation === "16:9"
    ? "crop=ih*9/16:ih:(iw-ih*9/16)/2:0,scale=1080:1920:flags=lanczos"
    : "scale=1080:1920:flags=lanczos";

  await execFileAsync("ffmpeg", [
    "-y", "-ss", String(thumbTime), "-i", thumbClip.filePath, "-frames:v", "1", "-update", "1",
    "-vf", `${thumbVf},eq=contrast=1.14:brightness=0.03:saturation=1.22,colorbalance=rs=0.05:gs=0.02:bs=-0.04,unsharp=5:5:0.9:5:5:0.0`,
    "-q:v", "2", thumbBase
  ]);

  const cardW = 940, cardH = 204, cardR = 36, cardX = 70, cardY = 135;
  const tagW = 600, tagH = 56, tagR = 28, tagX = 240, tagY = cardY + 124;
  const thumbAss = `${buildAssHeader(1080, 1920).replace("HeroTitle,Segoe UI,44", "HeroTitle,Segoe UI,64").replace("HeroSub,Segoe UI,27", "HeroSub,Segoe UI,30")}` +
    `Dialogue: 0,0:00:00.00,0:00:01.00,Vector,,0,0,0,,{\\an7\\pos(${cardX},${cardY})\\1c&H181512&\\1a&H10&\\3c&H00B8FF&\\3a&H00&\\bord5\\shad12\\4c&H000000&\\4a&H55&\\p1}${roundedRectPath(cardW, cardH, cardR)}{\\p0}\n` +
    `Dialogue: 1,0:00:00.00,0:00:01.00,Vector,,0,0,0,,{\\an7\\pos(${tagX},${tagY})\\1c&H00B8FF&\\1a&H00&\\bord0\\shad0\\p1}${roundedRectPath(tagW, tagH, tagR)}{\\p0}\n` +
    `Dialogue: 2,0:00:00.00,0:00:01.00,HeroTitle,,0,0,0,,{\\an5\\pos(540,${cardY + 66})}${plan.dishTitle}\n` +
    `Dialogue: 2,0:00:00.00,0:00:01.00,HeroSub,,0,0,0,,{\\an5\\pos(540,${tagY + tagH / 2})\\1c&H181512&}${plan.hookSub}\n`;

  fs.writeFileSync(thumbAssPath, thumbAss, "utf8");
  const relThumbAss = path.relative(process.cwd(), thumbAssPath).replace(/\\/g, "/").replace(/^([A-Za-z]):/, "$1\\:");
  await execFileAsync("ffmpeg", ["-y", "-i", thumbBase, "-vf", `ass=${relThumbAss}`, "-frames:v", "1", "-update", "1", "-q:v", "2", thumbOut]);

  onProgress(100, "All outputs ready!");
  return {
    outputs,
    thumbnail: {
      fileName: `${slug}-Thumbnail.jpg`,
      filePath: thumbOut,
      url: `/media/done/${encodeURIComponent(slugify(projectName))}/${encodeURIComponent(`${slug}-Thumbnail.jpg`)}`
    }
  };
}
