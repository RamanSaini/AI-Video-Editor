import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const SCOPES = [
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/youtube.upload"
];

export class YouTubeClient {
  constructor(dataDir, redirectUri) {
    this.dataDir = dataDir;
    this.redirectUri = redirectUri;
    this.configPath = path.join(dataDir, "youtube_oauth.json");
    this.tokensPath = path.join(dataDir, "youtube_tokens.json");
    this.pendingStates = new Set();
    fs.mkdirSync(dataDir, { recursive: true });
  }

  getClientConfig() {
    if (!fs.existsSync(this.configPath)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(this.configPath, "utf8"));
      const cfg = raw.installed || raw.web || raw;
      if (!cfg.client_id || !cfg.client_secret) return null;
      return {
        client_id: cfg.client_id,
        client_secret: cfg.client_secret,
        auth_uri: cfg.auth_uri || "https://accounts.google.com/o/oauth2/v2/auth",
        token_uri: cfg.token_uri || "https://oauth2.googleapis.com/token"
      };
    } catch {
      return null;
    }
  }

  saveClientConfig(payload) {
    const cfg = payload.installed || payload.web || payload;
    if (!cfg.client_id || !cfg.client_secret) {
      throw new Error("Missing client_id or client_secret in OAuth configuration.");
    }
    fs.writeFileSync(this.configPath, JSON.stringify({
      client_id: String(cfg.client_id).trim(),
      client_secret: String(cfg.client_secret).trim(),
      auth_uri: cfg.auth_uri || "https://accounts.google.com/o/oauth2/v2/auth",
      token_uri: cfg.token_uri || "https://oauth2.googleapis.com/token"
    }, null, 2), "utf8");
  }

  getTokens() {
    if (!fs.existsSync(this.tokensPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(this.tokensPath, "utf8"));
    } catch {
      return null;
    }
  }

  saveTokens(tokens) {
    const existing = this.getTokens() || {};
    const merged = {
      ...existing,
      ...tokens,
      refresh_token: tokens.refresh_token || existing.refresh_token,
      expires_at: tokens.expires_in
        ? Date.now() + Number(tokens.expires_in) * 1000 - 60_000
        : existing.expires_at
    };
    fs.writeFileSync(this.tokensPath, JSON.stringify(merged, null, 2), "utf8");
    return merged;
  }

  disconnect() {
    if (fs.existsSync(this.tokensPath)) fs.unlinkSync(this.tokensPath);
  }

  createAuthUrl() {
    const cfg = this.getClientConfig();
    if (!cfg) throw new Error("OAuth Client ID & Secret not configured yet.");
    const state = crypto.randomBytes(16).toString("hex");
    this.pendingStates.add(state);
    const params = new URLSearchParams({
      client_id: cfg.client_id,
      redirect_uri: this.redirectUri,
      response_type: "code",
      scope: SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
      state
    });
    return `${cfg.auth_uri}?${params.toString()}`;
  }

  async exchangeCode(code, state) {
    if (state && this.pendingStates.size > 0 && !this.pendingStates.has(state)) {
      throw new Error("Invalid OAuth state parameter.");
    }
    this.pendingStates.delete(state);
    const cfg = this.getClientConfig();
    if (!cfg) throw new Error("OAuth config missing.");

    const body = new URLSearchParams({
      code,
      client_id: cfg.client_id,
      client_secret: cfg.client_secret,
      redirect_uri: this.redirectUri,
      grant_type: "authorization_code"
    });

    const res = await fetch(cfg.token_uri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error_description || data.error || "OAuth token exchange failed.");
    }
    return this.saveTokens(data);
  }

  async getValidAccessToken() {
    const tokens = this.getTokens();
    if (!tokens || !tokens.access_token) {
      throw new Error("YouTube account is not connected.");
    }
    if (tokens.expires_at && Date.now() < tokens.expires_at) {
      return tokens.access_token;
    }
    if (!tokens.refresh_token) {
      throw new Error("Access token expired and no refresh_token is available. Please reconnect.");
    }
    const cfg = this.getClientConfig();
    if (!cfg) throw new Error("OAuth config missing.");

    const body = new URLSearchParams({
      client_id: cfg.client_id,
      client_secret: cfg.client_secret,
      refresh_token: tokens.refresh_token,
      grant_type: "refresh_token"
    });
    const res = await fetch(cfg.token_uri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error_description || data.error || "Failed to refresh YouTube token.");
    }
    const saved = this.saveTokens(data);
    return saved.access_token;
  }

  async getChannelInfo() {
    const token = await this.getValidAccessToken();
    const res = await fetch(
      "https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails,statistics&mine=true",
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || "Failed to fetch YouTube channel.");
    const ch = data.items?.[0];
    if (!ch) throw new Error("No YouTube channel found for this Google account.");
    return {
      id: ch.id,
      title: ch.snippet?.title,
      customUrl: ch.snippet?.customUrl,
      thumbnail: ch.snippet?.thumbnails?.default?.url,
      subscriberCount: ch.statistics?.subscriberCount,
      videoCount: ch.statistics?.videoCount,
      uploadsPlaylistId: ch.contentDetails?.relatedPlaylists?.uploads
    };
  }

  async listChannelVideos(maxResults = 25) {
    const token = await this.getValidAccessToken();
    const ch = await this.getChannelInfo();
    if (!ch.uploadsPlaylistId) return [];

    const plRes = await fetch(
      `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${encodeURIComponent(ch.uploadsPlaylistId)}&maxResults=${maxResults}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const plData = await plRes.json();
    if (!plRes.ok) throw new Error(plData.error?.message || "Failed to fetch channel videos.");

    return (plData.items || []).map((item) => ({
      videoId: item.contentDetails?.videoId,
      title: item.snippet?.title,
      publishedAt: item.snippet?.publishedAt,
      thumbnail: item.snippet?.thumbnails?.medium?.url || item.snippet?.thumbnails?.default?.url,
      url: `https://www.youtube.com/watch?v=${item.contentDetails?.videoId}`
    }));
  }

  async uploadVideo({ filePath, title, description, tags = [], privacyStatus = "private", categoryId = "26", thumbnailPath = null }, onProgress = () => {}) {
    const token = await this.getValidAccessToken();
    const stat = fs.statSync(filePath);
    const totalBytes = stat.size;

    const metadata = {
      snippet: {
        title: String(title).slice(0, 100),
        description: String(description || "").slice(0, 5000),
        tags: Array.isArray(tags) ? tags.slice(0, 30) : [],
        categoryId: String(categoryId || "26") // 26 = Howto & Style
      },
      status: {
        privacyStatus: ["private", "unlisted", "public"].includes(privacyStatus) ? privacyStatus : "private",
        selfDeclaredMadeForKids: false
      }
    };

    const initRes = await fetch(
      "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Length": String(totalBytes),
          "X-Upload-Content-Type": "video/mp4"
        },
        body: JSON.stringify(metadata)
      }
    );

    if (!initRes.ok) {
      const errText = await initRes.text();
      throw new Error(`YouTube upload init failed (${initRes.status}): ${errText}`);
    }

    const uploadUrl = initRes.headers.get("location");
    if (!uploadUrl) throw new Error("YouTube did not return a resumable upload location.");

    const CHUNK_SIZE = 8 * 1024 * 1024; // 8 MiB
    const fd = fs.openSync(filePath, "r");
    let offset = 0;
    let uploadedVideo = null;

    try {
      const buf = Buffer.allocUnsafe(Math.min(CHUNK_SIZE, totalBytes));
      while (offset < totalBytes) {
        const toRead = Math.min(CHUNK_SIZE, totalBytes - offset);
        const bytesRead = fs.readSync(fd, buf, 0, toRead, offset);
        const chunk = buf.subarray(0, bytesRead);
        const endByte = offset + bytesRead - 1;

        const putRes = await fetch(uploadUrl, {
          method: "PUT",
          headers: {
            "Content-Length": String(bytesRead),
            "Content-Range": `bytes ${offset}-${endByte}/${totalBytes}`,
            "Content-Type": "video/mp4"
          },
          body: chunk
        });

        offset += bytesRead;
        onProgress(Math.round((offset / totalBytes) * 90));

        if (putRes.status === 200 || putRes.status === 201) {
          uploadedVideo = await putRes.json();
          break;
        }
        if (putRes.status !== 308) {
          const errText = await putRes.text();
          throw new Error(`Chunk upload failed (${putRes.status}): ${errText}`);
        }
      }
    } finally {
      fs.closeSync(fd);
    }

    if (!uploadedVideo?.id) {
      throw new Error("Video upload finished without returning a video ID.");
    }

    if (thumbnailPath && fs.existsSync(thumbnailPath)) {
      const thumbBuf = fs.readFileSync(thumbnailPath);
      const ext = path.extname(thumbnailPath).toLowerCase();
      const mime = ext === ".png" ? "image/png" : "image/jpeg";
      const thumbRes = await fetch(
        `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(uploadedVideo.id)}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": mime,
            "Content-Length": String(thumbBuf.length)
          },
          body: thumbBuf
        }
      );
      if (!thumbRes.ok) {
        const errText = await thumbRes.text();
        return {
          videoId: uploadedVideo.id,
          url: `https://youtu.be/${uploadedVideo.id}`,
          thumbnailWarning: `Video uploaded, but thumbnail upload failed (${thumbRes.status}): ${errText}`
        };
      }
    }

    onProgress(100);
    return {
      videoId: uploadedVideo.id,
      url: `https://youtu.be/${uploadedVideo.id}`,
      studioUrl: `https://studio.youtube.com/video/${uploadedVideo.id}/edit`
    };
  }
}
