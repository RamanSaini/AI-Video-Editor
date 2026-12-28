const state = {
  projects: [],
  doneItems: [],
  analysis: null,
  ytConnected: false,
  musicFiles: []
};

const $ = (id) => document.getElementById(id);

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function fmtSize(bytes) {
  if (!bytes) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}

async function pollJob(jobId, label) {
  const banner = $("jobBanner");
  const title = $("jobTitle");
  const bar = $("jobProgressBar");
  const msg = $("jobMessage");
  banner.style.display = "block";
  title.textContent = label;

  while (true) {
    const job = await api(`/api/jobs/${jobId}`);
    bar.style.width = `${job.progress || 0}%`;
    msg.textContent = `${job.progress || 0}% — ${job.message || ""}`;
    if (job.status === "done") return job.result;
    if (job.status === "error") throw new Error(job.error || "Job failed");
    await new Promise((r) => setTimeout(r, 900));
  }
}

async function refreshHealthAndSettings() {
  try {
    const h = await api("/api/health");
    $("healthFfmpeg").textContent = `FFmpeg: ${h.ffmpeg ? "OK" : "Missing"}`;
    $("healthFfmpeg").className = `pill ${h.ffmpeg ? "ok" : "warn"}`;
    $("healthYtdlp").textContent = `yt-dlp: ${h.ytDlp ? "OK" : "Missing"}`;
    $("healthYtdlp").className = `pill ${h.ytDlp ? "ok" : "warn"}`;
    $("redirectUriCode").textContent = h.redirectUri;
  } catch (e) {
    console.error(e);
  }

  try {
    const s = await api("/api/settings");
    $("geminiKeyStatus").textContent = s.hasGeminiKey ? `Saved key: ${s.geminiKeyHint}` : "No Gemini key configured (local template mode active).";
  } catch (e) {
    console.error(e);
  }
}

async function refreshYouTubeStatus() {
  try {
    const yt = await api("/api/youtube/status");
    state.ytConnected = Boolean(yt.connected);
    const pill = $("ytStatusPill");
    if (yt.connected && yt.channel) {
      pill.textContent = `YouTube: ${yt.channel.title}`;
      pill.className = "pill ok";
      $("btnBrowseMyYt").disabled = false;
      $("btnUploadYt").disabled = false;
      $("ytUploadHint").textContent = `Publishing to channel "${yt.channel.title}"`;
    } else {
      pill.textContent = yt.configured ? "YouTube: Needs Auth" : "YouTube: Not Connected";
      pill.className = "pill warn";
      $("btnBrowseMyYt").disabled = true;
      $("btnUploadYt").disabled = true;
      $("ytUploadHint").textContent = "Connect your YouTube account above to enable direct publishing.";
    }
  } catch (e) {
    console.error(e);
  }
}

async function refreshProjects() {
  const data = await api("/api/projects");
  state.projects = data.projects || [];
  state.doneItems = data.doneItems || [];

  const sel = $("projectSelect");
  sel.innerHTML = "";
  for (const p of state.projects) {
    const opt = document.createElement("option");
    opt.value = p.name;
    opt.textContent = `${p.name} (${p.files.length} clip${p.files.length === 1 ? "" : "s"})`;
    sel.appendChild(opt);
  }
  updateSelectedProjectHint();
  renderOutputsLibrary();
}

function updateSelectedProjectHint() {
  const proj = state.projects.find((p) => p.name === $("projectSelect").value);
  if (!proj) {
    $("selectedFilesHint").textContent = "No raw footage found yet. Upload or import via YouTube.";
    return;
  }
  const totalBytes = proj.files.reduce((a, b) => a + b.size, 0);
  $("selectedFilesHint").textContent = `Files: ${proj.files.map((f) => f.name).join(", ")} (${fmtSize(totalBytes)})`;

  const musicSel = $("musicSelect");
  musicSel.innerHTML = "";
  for (const m of proj.musicFiles || []) {
    const opt = document.createElement("option");
    opt.value = m.path;
    opt.textContent = m.name;
    musicSel.appendChild(opt);
  }
}

function renderOutputsLibrary() {
  const grid = $("outputsGrid");
  const vidSel = $("ytUploadFile");
  const thumbSel = $("ytUploadThumb");
  grid.innerHTML = "";
  vidSel.innerHTML = "";
  thumbSel.innerHTML = '<option value="">None (use video frame)</option>';

  const sorted = [...state.doneItems].reverse();
  for (const item of sorted) {
    const isImg = /\.(jpg|png)$/i.test(item.name);
    const card = document.createElement("div");
    card.className = "output-card";
    card.innerHTML = `
      <div><strong>${item.name}</strong></div>
      <div class="muted">${item.project} • ${fmtSize(item.size)}</div>
      ${isImg ? `<img src="${item.url}" alt="${item.name}">` : `<video src="${item.url}" controls preload="metadata"></video>`}
      <div class="row">
        <a class="btn" href="${item.url}" download="${item.name}">Download</a>
        ${!isImg ? `<button data-path="${item.path}" class="btnSelectUpload">Select for YouTube</button>` : ""}
      </div>
    `;
    grid.appendChild(card);

    if (isImg) {
      const opt = document.createElement("option");
      opt.value = item.path;
      opt.textContent = `${item.project} / ${item.name}`;
      thumbSel.appendChild(opt);
    } else {
      const opt = document.createElement("option");
      opt.value = item.path;
      opt.textContent = `${item.project} / ${item.name} (${fmtSize(item.size)})`;
      vidSel.appendChild(opt);
    }
  }

  for (const btn of grid.querySelectorAll(".btnSelectUpload")) {
    btn.addEventListener("click", () => {
      vidSel.value = btn.dataset.path;
      vidSel.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }
}

function renderAnalysisUI(analysis) {
  state.analysis = analysis;
  $("editorSection").style.display = "block";
  const clipsDiv = $("clipsContainer");
  clipsDiv.innerHTML = "";

  for (const c of analysis.clips) {
    const card = document.createElement("div");
    card.className = "clip-card";
    const thumbsHtml = c.samples.map((s) =>
      `<img src="${s.thumbRel}" title="Click to set thumbnail (${s.time}s)" data-clip="${c.index}" data-time="${s.time}" class="${analysis.plan.bestThumbClip === c.index && Math.abs(analysis.plan.bestThumbTime - s.time) < 1 ? "selected" : ""}">`
    ).join("");
    card.innerHTML = `
      <div><strong>${c.index + 1}. ${c.fileName}</strong></div>
      <div class="muted">${c.width}×${c.height} (${c.orientation}) • ${c.duration.toFixed(1)}s • RMS ${c.rmsDb.toFixed(1)} dB</div>
      <div class="thumbs-strip mt-1">${thumbsHtml}</div>
    `;
    clipsDiv.appendChild(card);
  }

  clipsDiv.querySelectorAll("img").forEach((img) => {
    img.addEventListener("click", () => {
      clipsDiv.querySelectorAll("img").forEach((i) => i.classList.remove("selected"));
      img.classList.add("selected");
      state.analysis.plan.bestThumbClip = Number(img.dataset.clip);
      state.analysis.plan.bestThumbTime = Number(img.dataset.time);
    });
  });

  $("planDishTitle").value = analysis.plan.dishTitle || "";
  $("planHookSub").value = analysis.plan.hookSub || "";
  $("planCtaTitle").value = analysis.plan.ctaTitle || "";
  $("planCtaSub").value = analysis.plan.ctaSub || "";

  $("ytTitle").value = analysis.plan.seoTitle || "";
  $("ytDescription").value = analysis.plan.seoDescription || "";
  $("ytTags").value = analysis.plan.seoTags || "";

  const stepsDiv = $("stepsContainer");
  stepsDiv.innerHTML = "";
  for (const st of analysis.plan.steps || []) {
    const box = document.createElement("div");
    box.className = "clip-card";
    box.innerHTML = `
      <label>Clip ${st.clipIndex + 1} Tag</label>
      <input type="text" class="stepTag" data-idx="${st.clipIndex}" value="${st.tag}">
      <label class="mt-1">Step Description</label>
      <input type="text" class="stepLabel" data-idx="${st.clipIndex}" value="${st.label}">
    `;
    stepsDiv.appendChild(box);
  }
}

function uploadFileStream(file, projectName) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const url = `/api/upload?project=${encodeURIComponent(projectName)}&filename=${encodeURIComponent(file.name)}`;
    xhr.open("PUT", url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const pct = Math.round((e.loaded / e.total) * 100);
        $("uploadProgressBox").style.display = "block";
        $("uploadProgressBar").style.width = `${pct}%`;
        $("uploadStatusText").textContent = `Uploading ${file.name}: ${pct}% (${fmtSize(e.loaded)} / ${fmtSize(e.total)})`;
      }
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new Error(data.error || `Upload failed (${xhr.status})`));
      } catch (err) {
        reject(err);
      }
    };
    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(file);
  });
}

async function handleRawUploads(files) {
  if (!files?.length) return;
  const projectName = $("uploadProjectName").value.trim() || `Shoot-${new Date().toISOString().slice(0, 10)}`;
  const uploadedPaths = [];
  for (const file of files) {
    const res = await uploadFileStream(file, projectName);
    uploadedPaths.push(res.path);
  }
  await refreshProjects();
  $("projectSelect").value = projectName;
  updateSelectedProjectHint();
  $("uploadStatusText").textContent = `Uploaded ${uploadedPaths.length} file(s) to raw/${projectName}. Running analyzer...`;
  const { jobId } = await api("/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectName, clipPaths: uploadedPaths })
  });
  const result = await pollJob(jobId, `Analyzing ${projectName}`);
  renderAnalysisUI(result);
}

// Event Listeners
$("projectSelect").addEventListener("change", updateSelectedProjectHint);
$("btnRefreshProjects").addEventListener("click", refreshProjects);

$("btnLoadProject").addEventListener("click", async () => {
  const proj = state.projects.find((p) => p.name === $("projectSelect").value);
  if (!proj || !proj.files.length) return alert("Select a project with video files.");
  try {
    const { jobId } = await api("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectName: proj.name, clipPaths: proj.files.map((f) => f.path) })
    });
    const res = await pollJob(jobId, `Analyzing ${proj.name}`);
    renderAnalysisUI(res);
  } catch (e) {
    alert(e.message);
  }
});

$("btnBrowseFiles").addEventListener("click", () => $("fileInput").click());
$("fileInput").addEventListener("change", (e) => handleRawUploads(e.target.files).catch((err) => alert(err.message)));

const dz = $("dropzone");
dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
dz.addEventListener("drop", (e) => {
  e.preventDefault();
  dz.classList.remove("dragover");
  handleRawUploads(e.dataTransfer.files).catch((err) => alert(err.message));
});

$("btnImportYt").addEventListener("click", async () => {
  const url = $("ytImportUrl").value.trim();
  const project = $("ytImportProject").value.trim() || "YT-Import";
  if (!url) return alert("Enter a YouTube URL.");
  try {
    const { jobId } = await api("/api/import-youtube", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, project })
    });
    const imp = await pollJob(jobId, "Downloading YouTube Video");
    await refreshProjects();
    $("projectSelect").value = imp.project;
    updateSelectedProjectHint();
    const { jobId: aJobId } = await api("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectName: imp.project, clipPaths: [imp.filePath] })
    });
    const analysis = await pollJob(aJobId, `Analyzing ${imp.fileName}`);
    renderAnalysisUI(analysis);
  } catch (e) {
    alert(e.message);
  }
});

$("btnBrowseMyYt").addEventListener("click", async () => {
  const box = $("ytChannelVideos");
  box.style.display = "block";
  box.innerHTML = '<p class="muted">Loading your YouTube videos...</p>';
  try {
    const { videos } = await api("/api/youtube/videos");
    if (!videos.length) {
      box.innerHTML = '<p class="muted">No videos found on this channel.</p>';
      return;
    }
    box.innerHTML = "";
    for (const v of videos) {
      const row = document.createElement("div");
      row.className = "yt-video-item mt-1";
      row.innerHTML = `
        <img src="${v.thumbnail || ""}" alt="">
        <div style="flex:1; min-width:0;">
          <div style="font-size:12px; font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${v.title}</div>
          <button class="mt-1" style="padding:4px 10px; font-size:11px;">Use This Video</button>
        </div>
      `;
      row.querySelector("button").addEventListener("click", () => {
        $("ytImportUrl").value = v.url;
        $("ytImportProject").value = v.title.slice(0, 28);
        $("btnImportYt").click();
      });
      box.appendChild(row);
    }
  } catch (e) {
    box.innerHTML = `<p class="muted">Error: ${e.message}</p>`;
  }
});

$("audioModeSelect").addEventListener("change", () => {
  $("musicPickerBox").style.display = $("audioModeSelect").value === "music" ? "block" : "none";
});

$("btnUploadMusic").addEventListener("click", () => $("musicFileInput").click());
$("musicFileInput").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const project = state.analysis?.projectName || $("projectSelect").value || "Music";
  const res = await uploadFileStream(file, project);
  const opt = document.createElement("option");
  opt.value = res.path;
  opt.textContent = res.fileName;
  $("musicSelect").appendChild(opt);
  $("musicSelect").value = res.path;
});

$("btnRenderAll").addEventListener("click", async () => {
  if (!state.analysis) return;
  const variants = [...document.querySelectorAll(".varChk:checked")].map((c) => c.value);
  if (!variants.length) return alert("Select at least one output variant.");

  const steps = [...document.querySelectorAll(".stepTag")].map((el) => {
    const idx = Number(el.dataset.idx);
    const labelEl = document.querySelector(`.stepLabel[data-idx="${idx}"]`);
    return { clipIndex: idx, tag: el.value.trim(), label: labelEl.value.trim() };
  });

  const payload = {
    projectName: state.analysis.projectName,
    clips: state.analysis.clips,
    variants,
    longOrientation: $("longOrientSelect").value,
    enableZooms: $("chkZooms").checked,
    enableSpeedRamps: $("chkSpeedRamps").checked,
    audioMode: $("audioModeSelect").value,
    musicPath: $("musicSelect").value || null,
    plan: {
      ...state.analysis.plan,
      dishTitle: $("planDishTitle").value.trim(),
      hookSub: $("planHookSub").value.trim(),
      ctaTitle: $("planCtaTitle").value.trim(),
      ctaSub: $("planCtaSub").value.trim(),
      steps
    }
  };

  try {
    const { jobId } = await api("/api/render", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const res = await pollJob(jobId, `Rendering ${payload.projectName}`);
    await refreshProjects();
    if (res.outputs?.[0]?.filePath) $("ytUploadFile").value = res.outputs[0].filePath;
    if (res.thumbnail?.filePath) $("ytUploadThumb").value = res.thumbnail.filePath;
    $("publishSection").scrollIntoView({ behavior: "smooth" });
  } catch (e) {
    alert(e.message);
  }
});

// YouTube OAuth Modal
$("btnOpenYtModal").addEventListener("click", () => $("ytModal").classList.add("open"));
$("btnCloseYtModal").addEventListener("click", () => $("ytModal").classList.remove("open"));

$("oauthJsonInput").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    const cfg = raw.installed || raw.web || raw;
    $("oauthClientId").value = cfg.client_id || "";
    $("oauthClientSecret").value = cfg.client_secret || "";
  } catch {
    alert("Invalid OAuth JSON file.");
  }
});

$("btnSaveOAuth").addEventListener("click", async () => {
  const client_id = $("oauthClientId").value.trim();
  const client_secret = $("oauthClientSecret").value.trim();
  if (!client_id || !client_secret) return alert("Enter Client ID and Client Secret.");
  try {
    await api("/api/youtube/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id, client_secret })
    });
    window.location.href = "/api/youtube/auth";
  } catch (e) {
    alert(e.message);
  }
});

$("btnDisconnectYt").addEventListener("click", async () => {
  await api("/api/youtube/disconnect", { method: "POST" });
  await refreshYouTubeStatus();
  $("ytModal").classList.remove("open");
});

$("btnUploadYt").addEventListener("click", async () => {
  const filePath = $("ytUploadFile").value;
  const thumbnailPath = $("ytUploadThumb").value || null;
  const title = $("ytTitle").value.trim();
  const description = $("ytDescription").value.trim();
  const tags = $("ytTags").value.trim();
  const privacyStatus = $("ytPrivacy").value;
  const categoryId = $("ytCategory").value;

  if (!filePath) return alert("Select a rendered video to upload.");
  if (!title) return alert("Enter a YouTube title.");

  try {
    const { jobId } = await api("/api/youtube/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filePath, thumbnailPath, title, description, tags, privacyStatus, categoryId })
    });
    const res = await pollJob(jobId, "Uploading to YouTube");
    $("ytUploadResult").innerHTML = `
      <span class="pill ok">Uploaded! <a href="${res.url}" target="_blank" style="color:inherit;margin-left:6px;">${res.url}</a></span>
      ${res.thumbnailWarning ? `<p class="muted mt-1">${res.thumbnailWarning}</p>` : ""}
    `;
  } catch (e) {
    alert(e.message);
  }
});

// Gemini Settings Modal
$("btnOpenSettings").addEventListener("click", () => $("settingsModal").classList.add("open"));
$("btnCloseSettings").addEventListener("click", () => $("settingsModal").classList.remove("open"));
$("btnSaveSettings").addEventListener("click", async () => {
  await api("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ geminiApiKey: $("geminiKeyInput").value.trim() })
  });
  await refreshHealthAndSettings();
  $("settingsModal").classList.remove("open");
});

// Init
(async function init() {
  await refreshHealthAndSettings();
  await refreshYouTubeStatus();
  await refreshProjects();
})();
