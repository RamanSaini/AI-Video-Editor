import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeProject, importFromYouTube, renderProjectSuite, resolveYtDlpBin, slugify } from "./pipeline.mjs";
import { YouTubeClient } from "./youtube.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const RAW_DIR = path.join(ROOT_DIR, "raw");
const DONE_DIR = path.join(ROOT_DIR, "done");
const WORK_DIR = path.join(ROOT_DIR, "work", "studio");
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const SETTINGS_PATH = path.join(DATA_DIR, "settings.json");

const PORT = Number(process.env.STUDIO_PORT || 3456);
const HOST = "127.0.0.1";
const REDIRECT_URI = `http://localhost:${PORT}/api/youtube/callback`;

fs.mkdirSync(RAW_DIR, { recursive: true });
fs.mkdirSync(DONE_DIR, { recursive: true });
fs.mkdirSync(WORK_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

const yt = new YouTubeClient(DATA_DIR, REDIRECT_URI);
const jobs = new Map();

function loadSettings() {
  if (!fs.existsSync(SETTINGS_PATH)) return { geminiApiKey: "" };
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_PATH, "utf8"));
  } catch {
    return { geminiApiKey: "" };
  }
}

function saveSettings(next) {
  const cur = loadSettings();
  const merged = { ...cur, ...next };
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(merged, null, 2), "utf8");
  return merged;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function readJsonBody(req, limitBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const str = Buffer.concat(chunks).toString("utf8");
        resolve(str ? JSON.parse(str) : {});
      } catch (err) {
        reject(new Error(`Invalid JSON: ${err.message}`));
      }
    });
    req.on("error", reject);
  });
}

function createJob(type, label, runner) {
  const id = crypto.randomBytes(8).toString("hex");
  const job = {
    id,
    type,
    label,
    status: "running",
    progress: 0,
    message: "Starting...",
    result: null,
    error: null,
    createdAt: Date.now()
  };
  jobs.set(id, job);

  const onProgress = (pct, msg) => {
    job.progress = pct;
    if (msg) job.message = msg;
  };

  Promise.resolve()
    .then(() => runner(onProgress))
    .then((result) => {
      job.status = "done";
      job.progress = 100;
      job.message = "Completed";
      job.result = result;
    })
    .catch((err) => {
      job.status = "error";
      job.error = err.message || String(err);
      job.message = `Error: ${job.error}`;
    });

  return job;
}

function safeResolve(baseDir, relPath) {
  const cleaned = decodeURIComponent(relPath).replace(/^\/+/, "");
  const resolved = path.resolve(baseDir, cleaned);
  if (!resolved.startsWith(path.resolve(baseDir))) {
    return null;
  }
  return resolved;
}

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".mp4": "video/mp4",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4"
};

function serveFile(req, res, filePath) {
  if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_MAP[ext] || "application/octet-stream";
  const range = req.headers.range;

  if (range) {
    const match = range.match(/bytes=(\d+)-(\d*)/);
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Math.min(stat.size - 1, Number(match[2])) : stat.size - 1;
      if (start >= stat.size || end < start) {
        res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${stat.size}`,
        "Accept-Ranges": "bytes",
        "Content-Length": end - start + 1,
        "Content-Type": contentType
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }
  }

  res.writeHead(200, {
    "Content-Length": stat.size,
    "Accept-Ranges": "bytes",
    "Content-Type": contentType
  });
  fs.createReadStream(filePath).pipe(res);
}

function listWorkspaceSources() {
  const projects = [];
  const rawEntries = fs.readdirSync(RAW_DIR, { withFileTypes: true });
  const rootVideos = [];

  for (const ent of rawEntries) {
    if (ent.isDirectory()) {
      const dirPath = path.join(RAW_DIR, ent.name);
      const files = fs.readdirSync(dirPath)
        .filter((f) => /\.(mp4|mov|mkv|m4v|webm)$/i.test(f) && !/(\.temp\.mp4|\.part|\.f\d+\.mp4)$/i.test(f))
        .sort()
        .map((f) => ({
          name: f,
          path: path.join(dirPath, f),
          size: fs.statSync(path.join(dirPath, f)).size
        }));
      const musicFiles = fs.readdirSync(dirPath)
        .filter((f) => /\.(mp3|wav|m4a|aac)$/i.test(f))
        .map((f) => ({ name: f, path: path.join(dirPath, f) }));
      if (files.length > 0 || musicFiles.length > 0) {
        projects.push({ name: ent.name, type: "folder", files, musicFiles });
      }
    } else if (/\.(mp4|mov|mkv|m4v|webm)$/i.test(ent.name)) {
      rootVideos.push({
        name: ent.name,
        path: path.join(RAW_DIR, ent.name),
        size: fs.statSync(path.join(RAW_DIR, ent.name)).size
      });
    }
  }

  for (const rv of rootVideos) {
    projects.push({ name: path.parse(rv.name).name, type: "single", files: [rv], musicFiles: [] });
  }

  const doneItems = [];
  for (const ent of fs.readdirSync(DONE_DIR, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      const subDir = path.join(DONE_DIR, ent.name);
      for (const f of fs.readdirSync(subDir)) {
        if (/\.(mp4|jpg|png)$/i.test(f)) {
          doneItems.push({
            project: ent.name,
            name: f,
            size: fs.statSync(path.join(subDir, f)).size,
            path: path.join(subDir, f),
            url: `/media/done/${encodeURIComponent(ent.name)}/${encodeURIComponent(f)}`
          });
        }
      }
    } else if (/\.(mp4|jpg|png)$/i.test(ent.name)) {
      doneItems.push({
        project: "Root",
        name: ent.name,
        size: fs.statSync(path.join(DONE_DIR, ent.name)).size,
        path: path.join(DONE_DIR, ent.name),
        url: `/media/done/${encodeURIComponent(ent.name)}`
      });
    }
  }

  return { projects, doneItems };
}

function checkBin(cmd, flag = "-version") {
  try {
    execFileSync(cmd, [flag], { stdio: "pipe", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, `http://${HOST}:${PORT}`);
    const pathname = reqUrl.pathname;

    // Health
    if (req.method === "GET" && pathname === "/api/health") {
      return sendJson(res, 200, {
        ok: true,
        ffmpeg: checkBin("ffmpeg", "-version"),
        ytDlp: checkBin(resolveYtDlpBin(), "--version"),
        redirectUri: REDIRECT_URI
      });
    }

    // Settings
    if (req.method === "GET" && pathname === "/api/settings") {
      const s = loadSettings();
      return sendJson(res, 200, {
        hasGeminiKey: Boolean(s.geminiApiKey),
        geminiKeyHint: s.geminiApiKey ? `${s.geminiApiKey.slice(0, 6)}...${s.geminiApiKey.slice(-4)}` : ""
      });
    }
    if (req.method === "POST" && pathname === "/api/settings") {
      const body = await readJsonBody(req);
      const saved = saveSettings({ geminiApiKey: String(body.geminiApiKey || "").trim() });
      return sendJson(res, 200, { ok: true, hasGeminiKey: Boolean(saved.geminiApiKey) });
    }

    // Projects & Outputs
    if (req.method === "GET" && pathname === "/api/projects") {
      return sendJson(res, 200, listWorkspaceSources());
    }

    // Streaming file upload (supports multi-GB 4K MP4s!)
    if (req.method === "PUT" && pathname === "/api/upload") {
      const project = slugify(reqUrl.searchParams.get("project") || "New-Shoot");
      const rawName = path.basename(reqUrl.searchParams.get("filename") || `clip_${Date.now()}.mp4`);
      const safeName = rawName.replace(/[^a-zA-Z0-9._ -]/g, "_");
      const destDir = path.join(RAW_DIR, project);
      fs.mkdirSync(destDir, { recursive: true });
      const destPath = path.join(destDir, safeName);

      await new Promise((resolve, reject) => {
        const ws = fs.createWriteStream(destPath);
        req.pipe(ws);
        ws.on("finish", resolve);
        ws.on("error", reject);
        req.on("error", reject);
      });

      return sendJson(res, 200, {
        ok: true,
        project,
        fileName: safeName,
        path: destPath,
        size: fs.statSync(destPath).size
      });
    }

    // Import from YouTube URL via yt-dlp
    if (req.method === "POST" && pathname === "/api/import-youtube") {
      const body = await readJsonBody(req);
      const url = String(body.url || "").trim();
      const project = slugify(body.project || "YT-Import");
      if (!url) return sendJson(res, 400, { error: "YouTube URL is required." });

      const destDir = path.join(RAW_DIR, project);
      const job = createJob("import", `Importing YouTube video into ${project}`, async (onProgress) => {
        const filePath = await importFromYouTube(url, destDir, onProgress);
        return { project, filePath, fileName: path.basename(filePath) };
      });
      return sendJson(res, 202, { jobId: job.id });
    }

    // Analyze clips
    if (req.method === "POST" && pathname === "/api/analyze") {
      const body = await readJsonBody(req);
      const clipPaths = Array.isArray(body.clipPaths) ? body.clipPaths : [];
      const projectName = String(body.projectName || "Untitled-Project");
      if (clipPaths.length === 0) return sendJson(res, 400, { error: "Select at least one raw clip." });

      const settings = loadSettings();
      const job = createJob("analyze", `Analyzing ${clipPaths.length} clip(s) for ${projectName}`, (onProgress) =>
        analyzeProject({
          projectName,
          clipPaths,
          workBaseDir: WORK_DIR,
          geminiApiKey: settings.geminiApiKey
        }, onProgress)
      );
      return sendJson(res, 202, { jobId: job.id });
    }

    // Render Long + Shorts + Thumbnail
    if (req.method === "POST" && pathname === "/api/render") {
      const body = await readJsonBody(req);
      if (!body.clips?.length || !body.plan) {
        return sendJson(res, 400, { error: "Analyzed clips and edit plan are required." });
      }
      const job = createJob("render", `Rendering ${body.projectName || "Project"}`, (onProgress) =>
        renderProjectSuite({
          ...body,
          workBaseDir: WORK_DIR,
          doneBaseDir: DONE_DIR
        }, onProgress)
      );
      return sendJson(res, 202, { jobId: job.id });
    }

    // Job polling
    if (req.method === "GET" && pathname.startsWith("/api/jobs/")) {
      const id = pathname.slice("/api/jobs/".length);
      const job = jobs.get(id);
      if (!job) return sendJson(res, 404, { error: "Job not found" });
      return sendJson(res, 200, job);
    }

    // YouTube OAuth Routes
    if (req.method === "GET" && pathname === "/api/youtube/status") {
      const hasConfig = Boolean(yt.getClientConfig());
      const tokens = yt.getTokens();
      if (!hasConfig || !tokens?.access_token) {
        return sendJson(res, 200, { configured: hasConfig, connected: false, redirectUri: REDIRECT_URI });
      }
      try {
        const channel = await yt.getChannelInfo();
        return sendJson(res, 200, { configured: true, connected: true, channel, redirectUri: REDIRECT_URI });
      } catch (err) {
        return sendJson(res, 200, { configured: true, connected: false, error: err.message, redirectUri: REDIRECT_URI });
      }
    }

    if (req.method === "POST" && pathname === "/api/youtube/config") {
      const body = await readJsonBody(req);
      yt.saveClientConfig(body);
      return sendJson(res, 200, { ok: true, redirectUri: REDIRECT_URI });
    }

    if (req.method === "GET" && pathname === "/api/youtube/auth") {
      const authUrl = yt.createAuthUrl();
      res.writeHead(302, { Location: authUrl });
      res.end();
      return;
    }

    if (req.method === "GET" && pathname === "/api/youtube/callback") {
      const code = reqUrl.searchParams.get("code");
      const state = reqUrl.searchParams.get("state");
      const errParam = reqUrl.searchParams.get("error");
      if (errParam) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<h3>YouTube authorization failed: ${errParam}</h3><p><a href="/">Back to Studio</a></p>`);
        return;
      }
      await yt.exchangeCode(code, state);
      res.writeHead(302, { Location: "/?yt=connected" });
      res.end();
      return;
    }

    if (req.method === "POST" && pathname === "/api/youtube/disconnect") {
      yt.disconnect();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "GET" && pathname === "/api/youtube/videos") {
      const videos = await yt.listChannelVideos(25);
      return sendJson(res, 200, { videos });
    }

    if (req.method === "POST" && pathname === "/api/youtube/upload") {
      const body = await readJsonBody(req);
      if (!body.filePath || !fs.existsSync(body.filePath)) {
        return sendJson(res, 400, { error: "Video file not found on disk." });
      }
      const tags = Array.isArray(body.tags)
        ? body.tags
        : String(body.tags || "").split(",").map((s) => s.trim()).filter(Boolean);

      const job = createJob("youtube_upload", `Uploading ${path.basename(body.filePath)} to YouTube`, (onProgress) =>
        yt.uploadVideo({
          filePath: body.filePath,
          title: body.title,
          description: body.description,
          tags,
          privacyStatus: body.privacyStatus || "private",
          categoryId: body.categoryId || "26",
          thumbnailPath: body.thumbnailPath || null
        }, onProgress)
      );
      return sendJson(res, 202, { jobId: job.id });
    }

    // Media Serving (done, work/studio, raw)
    if (req.method === "GET" && pathname.startsWith("/media/done/")) {
      return serveFile(req, res, safeResolve(DONE_DIR, pathname.slice("/media/done/".length)));
    }
    if (req.method === "GET" && pathname.startsWith("/media/work/")) {
      return serveFile(req, res, safeResolve(WORK_DIR, pathname.slice("/media/work/".length)));
    }
    if (req.method === "GET" && pathname.startsWith("/media/raw/")) {
      return serveFile(req, res, safeResolve(RAW_DIR, pathname.slice("/media/raw/".length)));
    }

    // Static frontend
    if (req.method === "GET") {
      const rel = pathname === "/" ? "index.html" : pathname.slice(1);
      const target = safeResolve(PUBLIC_DIR, rel);
      return serveFile(req, res, target);
    }

    res.writeHead(404);
    res.end("Not found");
  } catch (err) {
    sendJson(res, 500, { error: err.message || "Internal server error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Kitchen AI Studio running at http://localhost:${PORT}`);
});
