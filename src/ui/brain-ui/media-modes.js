import { API } from "./api-client.js";
import { moveVoicePanelToBody, restoreVoicePanel, toggleHotspot } from "./hotspot.js";
import { shouldHandlePttKeyEvent } from "./voice-ptt.js";
import { initMusicColorBackdrop, extractCoverColors, deriveColorsFromText } from "./music-color.js";

const VOICE_SPACE_PTT_KEY = "ella-voice-space-ptt-enabled";

// ── Media modes (video / image) ──
export function initMediaModes() {
  const videoBtn      = document.getElementById("video-btn");
  const videoExitBtn  = document.getElementById("video-exit-btn");
  const videoFeed     = document.getElementById("video-feed");
  const videoFrame    = document.getElementById("video-frame");
  const videoSurface  = document.getElementById("video-surface");
  const videoBackdrop = document.getElementById("video-backdrop");
  const videoTitle    = document.getElementById("video-title");
  const imageExitBtn  = document.getElementById("image-exit-btn");
  const imageDisplay  = document.getElementById("image-display");
  const imageSurface  = document.getElementById("image-surface");
  const imageTitle    = document.getElementById("image-title");

  let videoStream = null;
  let videoActive = false;
  let imageActive = false;
  let videoKind   = "empty";
  let currentVideoSource = "";
  let currentVideoStart = null;
  // wall-clock ms when current play started/resumed; used to estimate elapsed
  // for cross-origin iframes (bilibili) where we can't read currentTime.
  let playResumeAt = null;

  function normalizeUrl(url = "") {
    return String(url || "").trim();
  }

  function localPathToUrl(src) {
    const s = String(src || "").trim();
    if (!s) return "";
    if (/^https?:\/\//i.test(s)) return s;
    // Local path (file:// or absolute) → backend HTTP media endpoint to avoid file:// CORS restriction
    let resolved = s;
    if (/^file:\/\//i.test(s)) {
      resolved = decodeURIComponent(s.replace(/^file:\/\/\//i, "").replace(/^file:\/\//i, ""));
    }
    const filename = resolved.split(/[\\/]/).filter(Boolean).pop() || "";
    if (!filename) return s;
    return "/media/music/" + encodeURIComponent(filename);
  }

  function extractYoutubeId(url) {
    return normalizeUrl(url).match(
      /(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([A-Za-z0-9_-]{6,})/
    )?.[1] || null;
  }

  function youtubeEmbedUrl(url, { autoplay = false, start = null } = {}) {
    const id = extractYoutubeId(url);
    if (!id) return null;
    const params = new URLSearchParams({
      enablejsapi: "1",
      playsinline: "1",
      rel: "0",
      autoplay: autoplay ? "1" : "0",
    });
    if (Number.isFinite(Number(start))) params.set("start", String(Math.max(0, Math.round(Number(start)))));
    return `https://www.youtube.com/embed/${id}?${params.toString()}`;
  }

  function extractBilibiliId(url) {
    const raw = normalizeUrl(url);
    return raw.match(/\/video\/(BV[A-Za-z0-9]+)/i)?.[1]
        || raw.match(/\b(BV[A-Za-z0-9]+)\b/i)?.[1]
        || null;
  }

  function bilibiliEmbedUrl(url, { autoplay = false, start = null } = {}) {
    const bvid = extractBilibiliId(url);
    if (!bvid) return null;
    const params = new URLSearchParams({
      bvid,
      autoplay: autoplay ? "1" : "0",
      high_quality: "1",
    });
    if (Number.isFinite(Number(start))) params.set("t", String(Math.max(0, Math.round(Number(start)))));
    return `https://player.bilibili.com/player.html?${params.toString()}`;
  }

  function iframeUrlFor(url, options) {
    return youtubeEmbedUrl(url, options) || bilibiliEmbedUrl(url, options);
  }

  function saveMediaHistory({ url, title, kind, videoId = null, platform = null }) {
    fetch(`${API}/media/history`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, title: title || "", kind, videoId, platform }),
    }).catch(() => {});
  }

  async function validateYoutubeUrl(url) {
    try {
      const oembed = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
      const res = await fetch(oembed, { signal: AbortSignal.timeout(5000) });
      return res.ok;
    } catch {
      return null; // network failure — don't block, allow playback to proceed
    }
  }

  function stopCamera() {
    videoStream?.getTracks().forEach(t => t.stop());
    videoStream = null;
  }

  function setPanelVisible(visible) {
    videoActive = Boolean(visible);
    document.body.classList.toggle("video-mode", videoActive);
    videoBtn?.classList.toggle("active", videoActive);
    if (videoActive) moveVoicePanelToBody();
    else restoreVoicePanel();
    window.dispatchEvent(new CustomEvent("ella:video-mode", {
      detail: { active: videoActive, kind: videoKind },
    }));
  }

  function pauseCurrentVideo() {
    if (videoKind === "youtube") {
      postFrameCommand("pauseVideo");
      playResumeAt = null;
    } else if (videoKind === "bilibili") {
      // bilibili iframe 跨域读不到 currentTime，用 wall-clock 估算累计进度
      if (playResumeAt) {
        const elapsed = (Date.now() - playResumeAt) / 1000;
        currentVideoStart = (Number(currentVideoStart) || 0) + elapsed;
      }
      playResumeAt = null;
      reloadFrameAutoplay(false);
    } else if (videoKind === "file") {
      try { videoFeed?.pause?.(); } catch {}
      playResumeAt = null;
    }
  }

  function resumeCurrentVideo() {
    if (videoKind === "youtube") {
      postFrameCommand("playVideo");
      playResumeAt = Date.now();
    } else if (videoKind === "bilibili") {
      reloadFrameAutoplay(true);
      playResumeAt = Date.now();
    } else if (videoKind === "file") {
      videoFeed?.play?.().catch(() => {});
      playResumeAt = Date.now();
    }
  }

  function resetVideoSurface() {
    stopCamera();
    if (videoFeed) {
      try { videoFeed.pause(); } catch {}
      videoFeed.removeAttribute("src");
      videoFeed.srcObject = null;
      videoFeed.hidden = true;
      videoFeed.load?.();
    }
    if (videoFrame) {
      videoFrame.src = "about:blank";
      videoFrame.hidden = true;
    }
    if (videoBackdrop) videoBackdrop.style.backgroundImage = "";
    videoSurface?.classList.remove("has-media");
    videoKind = "empty";
    currentVideoSource = "";
    currentVideoStart = null;
    playResumeAt = null;
  }

  function toggleVideoPanelVisibility() {
    if (videoActive) {
      pauseCurrentVideo();
      setPanelVisible(false);
    } else {
      if (musicActive) closeMusicPanel();
      setPanelVisible(true);
      if (videoKind !== "empty") resumeCurrentVideo();
    }
  }

  function closeAndDestroyVideo() {
    setPanelVisible(false);
    resetVideoSurface();
  }

  function setVideoModeActive(active) {
    if (!active) {
      closeAndDestroyVideo();
    } else {
      setPanelVisible(true);
    }
  }

  function setBackdrop(kind, url) {
    if (!videoBackdrop) return;
    if (kind === "youtube") {
      const id = extractYoutubeId(url);
      if (id) {
        videoBackdrop.style.backgroundImage =
          `url(https://img.youtube.com/vi/${id}/maxresdefault.jpg)`;
        return;
      }
    }
    // Bilibili / file / camera: solid color fallback (CSS already sets #000 background)
    videoBackdrop.style.backgroundImage = "";
  }

  async function showCamera({ title = "Camera", autoplay = true } = {}) {
    setPanelVisible(true);
    resetVideoSurface();
    if (videoTitle) videoTitle.textContent = title;
    try {
      videoStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      if (videoFeed) {
        videoFeed.hidden = false;
        videoFeed.muted = true;
        videoFeed.srcObject = videoStream;
        if (autoplay) videoFeed.play?.().catch(() => {});
      }
      videoSurface?.classList.add("has-media");
      videoKind = "camera";
    } catch (e) {
      console.warn("Camera access failed:", e);
    }
  }

  async function showVideo({
    url = "", title = "Video", autoplay = true,
    muted = false, volume = null, currentTime = null, camera = false,
  } = {}) {
    if (camera) { showCamera({ title, autoplay }); return; }

    const source = normalizeUrl(url);
    if (musicActive) closeMusicPanel();
    setPanelVisible(true);
    resetVideoSurface();
    currentVideoSource = source;
    currentVideoStart = Number.isFinite(Number(currentTime)) ? Math.max(0, Number(currentTime)) : null;
    if (videoTitle) videoTitle.textContent = title || "Video";

    const embedUrl = iframeUrlFor(source, { autoplay, start: currentTime });
    if (embedUrl && videoFrame) {
      videoFrame.hidden = false;
      videoFrame.src = embedUrl;
      videoSurface?.classList.add("has-media");
      videoKind = embedUrl.includes("youtube.com") ? "youtube" : "bilibili";
      if (autoplay) playResumeAt = Date.now();

      setBackdrop(videoKind, source);
      saveMediaHistory({
        url: source,
        title,
        kind: videoKind,
        videoId: videoKind === "youtube" ? extractYoutubeId(source) : extractBilibiliId(source),
        platform: videoKind,
      });

      if (videoKind === "youtube") {
        validateYoutubeUrl(source).then(ok => {
          if (ok === false) console.warn("[Media] YouTube video may not play (region block / private / deleted):", source);
        });
      }
      return;
    }

    if (videoFeed && source) {
      videoFeed.hidden = false;
      videoFeed.src = source;
      videoFeed.muted = Boolean(muted);
      if (Number.isFinite(Number(volume))) videoFeed.volume = Math.max(0, Math.min(1, Number(volume)));
      if (Number.isFinite(Number(currentTime))) videoFeed.currentTime = Math.max(0, Number(currentTime));
      videoSurface?.classList.add("has-media");
      videoKind = "file";
      saveMediaHistory({ url: source, title, kind: "file" });
      if (autoplay) {
        videoFeed.play?.().catch(() => {});
        playResumeAt = Date.now();
      }
    }
  }

  function postFrameCommand(command, args = []) {
    if (!videoFrame?.contentWindow || videoFrame.hidden) return;
    if (videoKind === "youtube") {
      videoFrame.contentWindow.postMessage(JSON.stringify({
        event: "command",
        func: command,
        args,
      }), "*");
    }
  }

  function reloadFrameAutoplay(autoplay) {
    if (!videoFrame || videoFrame.hidden || !currentVideoSource) return;
    const nextUrl = iframeUrlFor(currentVideoSource, {
      autoplay,
      start: currentVideoStart,
    });
    if (nextUrl) videoFrame.src = nextUrl;
  }

  function controlVideo({ action, volume, currentTime, autoplay } = {}) {
    const op = action || (autoplay ? "play" : null);
    if (op === "hide" || op === "close") { closeAndDestroyVideo(); return; }
    if (op === "play") resumeCurrentVideo();
    if (op === "pause") pauseCurrentVideo();
    if (Number.isFinite(Number(volume))) {
      const v = Math.max(0, Math.min(1, Number(volume)));
      if (videoFeed) { videoFeed.volume = v; videoFeed.muted = v === 0; }
      postFrameCommand("setVolume", [Math.round(v * 100)]);
    }
    if (Number.isFinite(Number(currentTime))) {
      const t = Math.max(0, Number(currentTime));
      currentVideoStart = t;
      if (videoFeed) videoFeed.currentTime = t;
      postFrameCommand("seekTo", [t, true]);
      // seek 后重置 elapsed 基线，下次 pause 时累计才正确
      if (playResumeAt) playResumeAt = Date.now();
    }
  }

  function setImageModeActive(active) {
    imageActive = Boolean(active);
    document.body.classList.toggle("image-mode", imageActive);
    if (!imageActive && imageDisplay) {
      imageDisplay.removeAttribute("src");
      imageDisplay.alt = "";
      imageSurface?.classList.remove("has-media");
    }
  }

  function showImage({ url = "", title = "Image", alt = "" } = {}) {
    const source = normalizeUrl(url);
    setImageModeActive(true);
    if (imageTitle) imageTitle.textContent = title || "Image";
    if (imageDisplay && source) {
      imageDisplay.src = source;
      imageDisplay.alt = alt || title || "";
      imageSurface?.classList.add("has-media");
    }
  }

  function handleMediaCommand(payload = {}) {
    const mode   = payload.mode || payload.kind;
    const action = payload.action || "show";
    if (mode === "image") {
      if (action === "hide" || action === "close") setImageModeActive(false);
      else showImage(payload);
      return { ok: true, mode: "image", action };
    }
    if (mode === "camera") {
      if (action === "hide" || action === "close") closeAndDestroyVideo();
      else showCamera(payload);
      return { ok: true, mode: "camera", action };
    }
    if (mode === "video") {
      if (action === "show" || payload.url || payload.camera) showVideo(payload);
      else controlVideo(payload);
      return { ok: true, mode: "video", action };
    }
    if (mode === "music" && window.ella?.platform === "darwin") {
      return { ok: false, mode: "music", action, error: "Use macOS Music.app via system_music" };
    }
    if (mode === "music") {
      if (action === "show" || payload.src || payload.playlist) showMusic(payload);
      else controlMusic(payload);
      return { ok: true, mode: "music", action };
    }
    return { ok: false, error: "unknown media mode" };
  }

  // ── Music mode ────────────────────────────────────────────────────────────
  const musicBtn       = document.getElementById("music-btn");
  const musicExitBtn   = document.getElementById("music-exit-btn");
  const musicAudio     = document.getElementById("music-audio");
  const musicPlayBtn   = document.getElementById("music-play");
  const musicPrevBtn   = document.getElementById("music-prev");
  const musicNextBtn   = document.getElementById("music-next");
  const musicSeek      = document.getElementById("music-seek");
  const musicVolInput  = document.getElementById("music-vol");
  const musicTimeCur   = document.getElementById("music-time-cur");
  const musicTimeTotal = document.getElementById("music-time-total");
  const musicMetaTitle  = document.getElementById("music-meta-title");
  const musicMetaArtist = document.getElementById("music-meta-artist");
  const musicCoverEl    = document.getElementById("music-cover");
  const musicCoverTitle = document.getElementById("music-cover-title");
  const musicCoverArtist = document.getElementById("music-cover-artist");
  const musicLyricsScroll = document.getElementById("music-lyrics-scroll");
  const musicNoLyrics     = document.getElementById("music-no-lyrics");
  const musicLyricPrevBtn = document.getElementById("music-lyric-prev");
  const musicLyricNextBtn = document.getElementById("music-lyric-next");

  let musicActive  = false;
  let musicPlaying = false;
  let musicWasPlayingBeforeHide = false;
  let lrcLines     = [];
  let playlist     = [];
  let playlistIdx  = 0;
  let isSeeking    = false;
  const systemMusicOnly = window.ella?.platform === "darwin";
  if (systemMusicOnly) {
    musicBtn?.remove();
    document.getElementById("music-panel")?.remove();
  } else {
    // 液态玻璃取色背景层（幂等初始化）
    initMusicColorBackdrop();
  }

  function parseLrc(text) {
    const lines = [];
    const re = /\[(\d+):(\d{1,2}(?:\.\d+)?)\](.*)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const t = parseInt(m[1], 10) * 60 + parseFloat(m[2]);
      const txt = m[3].trim();
      if (txt) lines.push({ time: t, text: txt });
    }
    return lines.sort((a, b) => a.time - b.time);
  }

  function fmtTime(s) {
    if (!isFinite(s) || s < 0) return "0:00";
    return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  }

  function setMusicPanelVisible(visible) {
    if (systemMusicOnly) return;
    musicActive = Boolean(visible);
    // 音乐面板已改为右栏 l2-dashboard 内的普通卡片（data-l2-module="music"），
    // markup 初始带 hidden。此处必须用 hidden 直接控制显隐，否则 body.music-mode
    // 加上了但卡片永远 display:none（[hidden]{display:none!important}）。
    const panel = document.getElementById("music-panel");
    if (panel) panel.hidden = !musicActive;
    document.body.classList.toggle("music-mode", musicActive);
    musicBtn?.classList.toggle("active", musicActive);
    if (musicActive) startSystemPoll(); else stopSystemPoll();
    window.dispatchEvent(new CustomEvent("ella:music-mode", {
      detail: { active: musicActive },
    }));
  }

  // 把当前曲目广播给两处粒子云：左栏 iframe（同页 postMessage）与独立粒子云窗口
  // （localStorage + storage 事件跨窗口）。粒子云"音乐"造型据此显示真实曲目并随节拍律动。
  const NOW_PLAYING_KEY = "ella_now_playing";
  const MUSIC_BEAT_KEY = "ella_music_beat";
  let lastTrack = { title: "", artist: "", album: "", cover: "", lrc: "" };

  // ── 音乐节拍检测：用 Web Audio AnalyserNode 分析正在播放曲目的低频能量，
  // 生成 beat strength（0..1）驱动粒子云球体随音乐跳动。Windows SMTC 只有元数据、
  // 拿不到系统音频流，但应用内曲库（musicAudio）是本地 <audio>，可拿到真实频谱。
  let beatAudioCtx = null, beatAnalyser = null, beatSrcNode = null;
  let beatRaf = 0, beatFreqData = null, beatAvg = 0, beatCooldown = 0;
  function initBeatAnalyser() {
    if (beatAnalyser || !musicAudio) return Boolean(beatAnalyser);
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      beatAudioCtx = new AC();
      beatSrcNode = beatAudioCtx.createMediaElementSource(musicAudio);
      beatAnalyser = beatAudioCtx.createAnalyser();
      beatAnalyser.fftSize = 512;
      beatAnalyser.smoothingTimeConstant = 0.75;
      beatSrcNode.connect(beatAnalyser);
      beatAnalyser.connect(beatAudioCtx.destination); // 必须接回扬声器，否则接管后没声音
      beatFreqData = new Uint8Array(beatAnalyser.frequencyBinCount);
      return true;
    } catch (_) { return false; }
  }
  function emitBeat(strength) {
    const payload = { strength, mode: "analyser", ts: Date.now() };
    try { localStorage.setItem(MUSIC_BEAT_KEY, JSON.stringify(payload)); } catch (_) {}
    try { window.dispatchEvent(new CustomEvent("ella:music-beat", { detail: payload })); } catch (_) {}
  }
  function beatLoop() {
    if (!musicPlaying) { beatRaf = 0; return; }
    if (beatAnalyser && beatFreqData) {
      try {
        beatAnalyser.getByteFrequencyData(beatFreqData);
        // 取最低若干 bin（低频鼓点能量），归一化到 0..1
        const bins = Math.min(12, beatFreqData.length);
        let sum = 0;
        for (let i = 0; i < bins; i++) sum += beatFreqData[i];
        const level = sum / (bins * 255);
        beatAvg = beatAvg * 0.85 + level * 0.15;      // 慢速均值作为基线
        const now = performance.now();
        // 峰值检测：瞬时能量明显高于基线且过了冷却时间 → 记一次鼓点
        if (level > beatAvg * 1.25 && level > 0.12 && now > beatCooldown) {
          emitBeat(Math.min(1, Math.max(0.25, level)));
          beatCooldown = now + 160;                   // ~160ms 冷却，避免每帧都触发
        }
      } catch (_) {}
    }
    beatRaf = requestAnimationFrame(beatLoop);
  }
  function startBeat() {
    if (!musicAudio || systemMusicOnly) return;
    if (initBeatAnalyser()) {
      try { beatAudioCtx?.resume?.(); } catch (_) {}
    }
    if (!beatRaf) beatRaf = requestAnimationFrame(beatLoop);
  }
  function stopBeat() {
    if (beatRaf) { cancelAnimationFrame(beatRaf); beatRaf = 0; }
    emitBeat(0);
  }

  function broadcastNowPlaying(playing = musicPlaying) {
    const payload = {
      action: lastTrack.title ? "show" : "hide",
      title: lastTrack.title,
      artist: lastTrack.artist,
      album: lastTrack.album,
      cover: lastTrack.cover,
      lyric: lastTrack.lrc || "",
      playing: Boolean(playing),
      duration: Number.isFinite(musicAudio?.duration) ? musicAudio.duration : 0,
      position: Number.isFinite(musicAudio?.currentTime) ? musicAudio.currentTime : 0,
      ts: Date.now(),
    };
    try { localStorage.setItem(NOW_PLAYING_KEY, JSON.stringify(payload)); } catch (_) {}
    try {
      window.dispatchEvent(new CustomEvent("ella:now-playing", { detail: payload }));
    } catch (_) {}
  }

  // ── 系统正在播放（Windows SMTC）─────────────────────────────────────────
  // 用户用 TuneFreeNext 等外部播放器听歌时，Ella 本地曲库为空，唱片机面板会一直空着。
  // 面板打开期间轮询后端 /media/system-now-playing（每次起 PowerShell，2.5s 一次，勿更密），
  // 拿到 playing 会话就接管面板元数据 + 广播给粒子云；读不到则回退本地曲库逻辑。
  // 接管期间暂停本地 <audio>，避免与系统播放器同时出声（双声道）。
  let systemPollTimer = 0;
  let systemTrackActive = false;
  const SYSTEM_POLL_MS = 2500;

  // 系统会话的进度外推 + 歌词同步状态
  let sysPosBase = 0;          // 最近一次轮询拿到的播放位置（秒）
  let sysPosStamp = 0;         // 该位置的采样时刻（Date.now()）
  let sysDuration = 0;
  let sysLyrics = [];          // [{ time: 秒|null, text }]
  let sysLyricIdx = -1;
  let sysMetaKey = "";         // 当前曲目 key，用于避免重复请求 meta
  let sysMetaLoading = false;
  let sysLyricTicker = 0;

  function sysCurrentPos() {
    if (!systemTrackActive) return 0;
    const elapsed = musicPlaying ? Math.max(0, Date.now() - sysPosStamp) / 1000 : 0;
    const pos = sysPosBase + elapsed;
    return sysDuration > 0 ? Math.min(pos, sysDuration) : pos;
  }

  function renderSystemLyrics() {
    if (!musicLyricsScroll) return;
    if (!sysLyrics.length) {
      musicLyricsScroll.innerHTML = "";
      if (musicNoLyrics) musicNoLyrics.hidden = false;
      return;
    }
    musicLyricsScroll.innerHTML = sysLyrics
      .map((l, i) => `<div class="lrc-line" data-idx="${i}">${l.text}</div>`)
      .join("");
    if (musicNoLyrics) musicNoLyrics.hidden = true;
    sysLyricIdx = -1;
  }

  function setSystemLyric(idx) {
    if (idx === sysLyricIdx) return;
    sysLyricIdx = idx;
    const lines = musicLyricsScroll ? musicLyricsScroll.querySelectorAll(".lrc-line") : [];
    lines.forEach((el, i) => el.classList.toggle("active", i === idx));
    const metaLyric = document.getElementById("music-meta-lyric");
    if (metaLyric) metaLyric.textContent = idx >= 0 ? (sysLyrics[idx]?.text || "") : "";
    const activeLine = lines[idx];
    if (activeLine) {
      const pane = document.getElementById("music-lyrics-pane");
      if (pane) pane.scrollTo({ top: activeLine.offsetTop - pane.clientHeight / 2 + activeLine.clientHeight / 2, behavior: "smooth" });
    }
  }

  function syncSystemProgress() {
    if (!systemTrackActive) return;
    const pos = sysCurrentPos();
    if (musicTimeCur) musicTimeCur.textContent = fmtTime(pos);
    if (sysDuration > 0) {
      if (musicTimeTotal) musicTimeTotal.textContent = fmtTime(sysDuration);
      if (musicSeek) {
        if (!isSeeking) musicSeek.value = String(pos);
        if (Number(musicSeek.max) !== Math.round(sysDuration)) musicSeek.max = String(Math.round(sysDuration));
      }
    }
    if (sysLyrics.length) {
      const synced = sysLyrics[0] && Number.isFinite(sysLyrics[0].time);
      if (synced) {
        let active = -1;
        for (let i = 0; i < sysLyrics.length; i++) {
          if (sysLyrics[i].time <= pos + 0.25) active = i;
          else break;
        }
        setSystemLyric(active);
      }
    }
  }

  function startSysLyricTicker() {
    if (sysLyricTicker) return;
    sysLyricTicker = setInterval(syncSystemProgress, 200);
  }
  function stopSysLyricTicker() {
    if (sysLyricTicker) { clearInterval(sysLyricTicker); sysLyricTicker = 0; }
  }

  async function loadSystemMeta(title, artist, album, duration) {
    const key = `${title}|${artist}|${album}`;
    if (key === sysMetaKey) return;
    sysMetaKey = key;
    sysLyrics = [];
    sysLyricIdx = -1;
    renderSystemLyrics();
    sysMetaLoading = true;
    try {
      const q = new URLSearchParams({ title, artist: artist || "", album: album || "" });
      if (duration > 0) q.set("duration", String(Math.round(duration)));
      const res = await fetch(`${API}/media/music-meta?${q}`, { cache: "no-store" });
      const meta = await res.json();
      if (sysMetaKey !== key) return; // 期间已切歌
      if (meta?.ok) {
        if (meta.cover && musicCoverEl) {
          musicCoverEl.style.background = "";
          musicCoverEl.style.backgroundImage = `url("${meta.cover}")`;
          musicCoverEl.style.backgroundSize = "cover";
          musicCoverEl.style.backgroundPosition = "center";
        }
        const synced = meta.syncedLyrics ? parseLrc(meta.syncedLyrics) : [];
        if (synced.length) {
          sysLyrics = synced;
        } else if (meta.plainLyrics) {
          sysLyrics = String(meta.plainLyrics).split(/\r?\n/).map(t => ({ time: null, text: t.trim() })).filter(l => l.text);
        } else {
          sysLyrics = [];
        }
        if (meta.instrumental && !sysLyrics.length && musicNoLyrics) musicNoLyrics.textContent = "纯音乐，无歌词";
        else if (musicNoLyrics) musicNoLyrics.textContent = "— 无歌词 —";
        renderSystemLyrics();
        lastTrack = { ...lastTrack, cover: meta.cover || "" };
        broadcastNowPlaying(musicPlaying);
      }
    } catch (_) {
      // 离线 / 网络失败：保留占位，不影响曲名与进度显示
    } finally {
      if (sysMetaKey === key) sysMetaLoading = false;
    }
  }

  function renderSystemTrack(status = {}) {
    const title = String(status.title || "");
    const artist = String(status.artist || "");
    const album = String(status.album || "");
    if (musicMetaTitle)  musicMetaTitle.textContent  = title;
    if (musicMetaArtist) musicMetaArtist.textContent = artist;
    if (musicCoverTitle)  musicCoverTitle.textContent  = title.slice(0, 14);
    if (musicCoverArtist) musicCoverArtist.textContent = artist;
    lastTrack = { title, artist, album, cover: lastTrack.cover || "", lrc: "" };
    void loadSystemMeta(title, artist, album, Number(status.duration_seconds) || 0);
  }

  function clearSystemTrack() {
    systemTrackActive = false;
    musicPlaying = false;
    document.body.classList.remove("music-playing");
    if (musicPlayBtn) musicPlayBtn.textContent = "▶";
    stopSysLyricTicker();
    sysMetaKey = "";
    sysLyrics = [];
    sysLyricIdx = -1;
    sysDuration = 0;
    renderSystemLyrics();
    if (musicCoverEl) { musicCoverEl.style.backgroundImage = ""; musicCoverEl.style.background = ""; }
    const metaLyric = document.getElementById("music-meta-lyric");
    if (metaLyric) metaLyric.textContent = "";
    broadcastNowPlaying(false);
  }

  async function pollSystemNowPlaying() {
    if (systemMusicOnly || !musicActive) return;
    let status;
    try {
      const res = await fetch(`${API}/media/system-now-playing`, { cache: "no-store" });
      status = await res.json();
    } catch (_) { return; }
    // 只要本机播放器有会话（即使暂停），就持续接管面板；不再自动回退内置曲库。
    // 用户明确要求「音乐面板连上本机播放软件」，所以这里以系统会话为准。
    const hasSystemSession = status?.ok && !!status?.title;
    if (hasSystemSession) {
      const wasActive = systemTrackActive;
      systemTrackActive = true;
      // 暂停本地音频，避免和本机播放器双声道；只暂停一次，不反复触发。
      if (musicAudio && !musicAudio.paused) musicAudio.pause();
      musicPlaying = status?.playback_state === "playing";
      document.body.classList.toggle("music-playing", musicPlaying);
      if (musicPlayBtn) musicPlayBtn.textContent = musicPlaying ? "⏸" : "▶";
      sysDuration = Math.max(0, Number(status.duration_seconds) || 0);
      sysPosBase = Math.max(0, Number(status.position_seconds) || 0);
      sysPosStamp = Date.now();
      const trackKey = `${status.title}|${status.artist || ""}|${status.album || ""}`;
      if (!wasActive || trackKey !== sysMetaKey) {
        renderSystemTrack(status);
      }
      broadcastNowPlaying(musicPlaying);
      syncSystemProgress();
      startSysLyricTicker();
    } else if (systemTrackActive) {
      // 系统会话消失：退出接管，回退到本地曲库状态，不空白卡死。
      clearSystemTrack();
    } else if (musicMetaTitle && /正在读取本机正在播放/.test(musicMetaTitle.textContent || "")) {
      // 面板打开但本机没有可读的媒体会话（没在放歌 / 播放器未注册 SMTC）
      musicMetaTitle.textContent = "未检测到正在播放的音乐";
      if (musicMetaArtist) musicMetaArtist.textContent = "在任意播放器播放后会自动显示";
      if (musicLyricsScroll) musicLyricsScroll.innerHTML = "";
      if (musicNoLyrics) musicNoLyrics.hidden = true;
    }
  }

  function startSystemPoll() {
    if (systemMusicOnly || systemPollTimer) return;
    pollSystemNowPlaying();               // 打开立即可见，不必等首个间隔
    systemPollTimer = setInterval(pollSystemNowPlaying, SYSTEM_POLL_MS);
  }

  function stopSystemPoll() {
    if (systemPollTimer) { clearInterval(systemPollTimer); systemPollTimer = 0; }
    stopSysLyricTicker();
  }

  // 音乐面板也可能从「右栏模块管理」（长按右栏 → 添加模块 → 正在播放）被直接显示，
  // 这条路不经过 showMusic/setMusicPanelVisible。监听 hidden 属性变化，面板一露出来就
  // 接管本机正在播放的会话，避免只显示空白占位。
  const musicPanelEl = document.getElementById("music-panel");
  if (musicPanelEl && typeof MutationObserver !== "undefined") {
    const panelObserver = new MutationObserver(() => {
      const visible = !musicPanelEl.hidden;
      if (visible && !musicActive) {
        musicActive = true;
        document.body.classList.add("music-mode");
        startSystemPoll();
      } else if (!visible && musicActive) {
        musicActive = false;
        document.body.classList.remove("music-mode");
        stopSystemPoll();
      }
    });
    panelObserver.observe(musicPanelEl, { attributes: true, attributeFilter: ["hidden"] });
  }

  // 把面板控制按钮转成 SMTC 命令下发给系统播放器。
  // 返回 true 表示已由系统接管处理，调用方应跳过本地 <audio> 操作。
  async function controlSystemMusic(action) {
    if (!systemTrackActive || systemMusicOnly) return false;
    try {
      const res = await fetch(`${API}/media/system-now-playing`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const result = await res.json();
      // 命令被接受后立刻拉一次最新状态刷新面板，不必等下一个轮询周期。
      if (result?.ok) setTimeout(pollSystemNowPlaying, 120);
      return true;
    } catch (_) { return false; }
  }

  function setMusicPlaying(playing) {
    if (systemMusicOnly) return;
    // 系统播放器接管中：播放/暂停按钮转成 SMTC toggle，不碰本地 <audio>。
    if (systemTrackActive) {
      controlSystemMusic("toggle");
      return;
    }
    musicPlaying = Boolean(playing);
    document.body.classList.toggle("music-playing", musicPlaying);
    if (musicPlayBtn) musicPlayBtn.textContent = musicPlaying ? "⏸" : "▶";
    if (musicPlaying) {
      musicAudio?.play?.().catch(() => {});
      startBeat();       // 播放时启动节拍检测，驱动粒子云随音乐跳动
    } else {
      musicAudio?.pause?.();
      stopBeat();        // 暂停时停拍并归零
    }
    broadcastNowPlaying(musicPlaying);
  }

  function loadLrc(lrcText) {
    lrcLines = lrcText ? parseLrc(lrcText) : [];
    if (musicLyricsScroll) {
      musicLyricsScroll.innerHTML = lrcLines
        .map((l, i) => `<div class="lrc-line" data-idx="${i}">${l.text}</div>`)
        .join("");
    }
    if (musicNoLyrics) musicNoLyrics.hidden = lrcLines.length > 0;
  }

  function syncLyrics(currentTime) {
    if (!lrcLines.length || !musicLyricsScroll) return;
    const active = updateActiveLrcIdx(currentTime);
    if (active < 0) return;
    const lines = musicLyricsScroll.querySelectorAll(".lrc-line");
    lines.forEach((el, i) => el.classList.toggle("active", i === active));
    const metaLyric = document.getElementById("music-meta-lyric");
    if (metaLyric) metaLyric.textContent = lrcLines[active]?.text || "";
    const activeLine = lines[active];
    if (activeLine) {
      const pane = document.getElementById("music-lyrics-pane");
      if (pane) pane.scrollTo({ top: activeLine.offsetTop - pane.clientHeight / 2 + activeLine.clientHeight / 2, behavior: "smooth" });
    }
  }

  // 当前激活的歌词行索引（供上一句/下一句跳转）
  let activeLrcIdx = -1;

  function updateActiveLrcIdx(currentTime) {
    let active = -1;
    for (let i = 0; i < lrcLines.length; i++) {
      if (lrcLines[i].time <= currentTime + 0.3) active = i;
      else break;
    }
    activeLrcIdx = active;
    return active;
  }

  /** 跳到上一句 / 下一句歌词（AI 与按钮共用），返回跳到的秒数或 null */
  function jumpLyric(dir) {
    if (!musicAudio || !lrcLines.length) return null;
    updateActiveLrcIdx(musicAudio.currentTime);
    let target = activeLrcIdx + dir;
    if (target < 0) target = 0;
    if (target >= lrcLines.length) target = lrcLines.length - 1;
    const t = lrcLines[target].time;
    musicAudio.currentTime = t;
    if (musicTimeCur) musicTimeCur.textContent = fmtTime(t);
    if (musicSeek) musicSeek.value = String(t);
    syncLyrics(t);
    return t;
  }

  function loadTrack(index, autoplay = true) {
    const track = playlist[index];
    if (!track || !musicAudio) return;

    musicAudio.src = localPathToUrl(track.src || "");
    musicAudio.volume = parseFloat(musicVolInput?.value ?? "0.8");

    const title  = track.title  || "未知曲目";
    const artist = track.artist || "";
    // 记录当前曲目供粒子云"音乐"造型读取
    lastTrack = { title, artist, album: track.album || "", cover: track.cover || "", lrc: track.lrc || "" };
    if (musicMetaTitle)  musicMetaTitle.textContent  = title;
    if (musicMetaArtist) musicMetaArtist.textContent = artist;
    if (musicCoverTitle)  musicCoverTitle.textContent  = title.slice(0, 14);
    if (musicCoverArtist) musicCoverArtist.textContent = artist;
    if (musicTimeCur)   musicTimeCur.textContent   = "0:00";
    if (musicTimeTotal) musicTimeTotal.textContent = "0:00";
    if (musicSeek)      { musicSeek.value = "0"; musicSeek.max = "100"; }

    if (track.cover && musicCoverEl) {
      const coverUrl = track.cover;
      musicCoverEl.style.backgroundImage = `url(${coverUrl})`;
      musicCoverEl.style.background = "";
      // 从封面取主色 → 全屏液态玻璃扭曲背景（切歌自动更换）
      extractCoverColors(coverUrl, `${coverUrl}|${title}`, `${title} ${artist}`);
    } else if (musicCoverEl) {
      musicCoverEl.style.backgroundImage = "";
      // 无封面：用曲名+艺人派生稳定色，封面与背景同源（不再是两套不同算法）
      const derived = deriveColorsFromText(`${title} ${artist}`);
      if (derived) {
        musicCoverEl.style.background =
          `linear-gradient(145deg, rgb(${derived[0].join(",")}), rgb(${derived[1].join(",")}))`;
      } else {
        musicCoverEl.style.background = "";
      }
      // 无封面时同样写入背景主色，保证 CSS 变量始终合法（否则背景声明整体失效）
      extractCoverColors("", `${title}|${artist}`, `${title} ${artist}`);
    }

    loadLrc(track.lrc || "");
    broadcastNowPlaying(autoplay);
    if (autoplay) setMusicPlaying(true);
  }

  // 面板被打开但没带本地曲目时：先占位「正在读取本机正在播放…」，
  // 等系统会话（SMTC）轮询接管；不要在本地起一个空 <audio> 抢播放。
  function showSystemPlaceholder() {
    playlist = [];
    playlistIdx = 0;
    lastTrack = { title: "", artist: "", album: "", cover: "", lrc: "" };
    if (musicMetaTitle) musicMetaTitle.textContent = "正在读取本机正在播放…";
    if (musicMetaArtist) musicMetaArtist.textContent = "";
    if (musicCoverTitle) musicCoverTitle.textContent = "♪";
    if (musicCoverArtist) musicCoverArtist.textContent = "";
    if (musicTimeCur) musicTimeCur.textContent = "0:00";
    if (musicTimeTotal) musicTimeTotal.textContent = "0:00";
    if (musicSeek) { musicSeek.value = "0"; musicSeek.max = "100"; }
    if (musicLyricsScroll) musicLyricsScroll.innerHTML = "";
    if (musicNoLyrics) musicNoLyrics.hidden = true;
    if (musicCoverEl) { musicCoverEl.style.backgroundImage = ""; musicCoverEl.style.background = ""; }
  }

  function showMusic({
    src = "", title = "", artist = "", lrc = "", cover = "",
    autoplay = true, playlist: pl = null,
  } = {}) {
    if (systemMusicOnly) return;
    if (videoActive) closeAndDestroyVideo();
    setMusicPanelVisible(true);
    if (pl && pl.length) {
      playlist = pl;
    } else if (src || title) {
      playlist = [{ src, title, artist, lrc, cover }];
    } else {
      // 空调用（例如语音/文字「打开音乐面板」）：直接交给系统会话轮询
      showSystemPlaceholder();
      return;
    }
    playlistIdx = 0;
    loadTrack(0, autoplay);
  }

  function closeMusicPanel() {
    if (systemMusicOnly) return;
    setMusicPlaying(false);
    lastTrack = { title: "", artist: "", album: "", cover: "", lrc: "" };
    broadcastNowPlaying(false);
    setMusicPanelVisible(false);
    if (musicAudio) musicAudio.src = "";
    lrcLines = [];
    if (musicLyricsScroll) musicLyricsScroll.innerHTML = "";
    const metaLyric = document.getElementById("music-meta-lyric");
    if (metaLyric) metaLyric.textContent = "";
    if (musicNoLyrics) musicNoLyrics.hidden = false;
  }

  function controlMusic({ action, volume, currentTime } = {}) {
    if (systemMusicOnly) return;
    if (action === "hide" || action === "close") { closeMusicPanel(); return; }
    if (action === "play")  setMusicPlaying(true);
    if (action === "pause") setMusicPlaying(false);
    if (action === "lyric_prev" || action === "prev_line") jumpLyric(-1);
    if (action === "lyric_next" || action === "next_line") jumpLyric(1);
    if (Number.isFinite(Number(volume))) {
      const v = Math.max(0, Math.min(1, Number(volume)));
      if (musicAudio) musicAudio.volume = v;
      if (musicVolInput) musicVolInput.value = String(v);
    }
    if (Number.isFinite(Number(currentTime)) && musicAudio) {
      musicAudio.currentTime = Math.max(0, Number(currentTime));
    }
  }

  function toggleMusicPanelVisibility() {
    if (systemMusicOnly) return;
    if (musicActive) {
      musicWasPlayingBeforeHide = musicPlaying;
      setMusicPlaying(false);
      setMusicPanelVisible(false);
    } else if (musicAudio?.src) {
      if (videoActive) closeAndDestroyVideo();
      setMusicPanelVisible(true);
      if (musicWasPlayingBeforeHide) setMusicPlaying(true);
    }
  }

  if (musicAudio) {
    musicAudio.addEventListener("loadedmetadata", () => {
      if (musicTimeTotal) musicTimeTotal.textContent = fmtTime(musicAudio.duration);
      if (musicSeek) musicSeek.max = String(musicAudio.duration || 100);
    });
    musicAudio.addEventListener("timeupdate", () => {
      if (isSeeking) return;
      const t = musicAudio.currentTime;
      if (musicTimeCur) musicTimeCur.textContent = fmtTime(t);
      if (musicSeek && musicAudio.duration) musicSeek.value = String(t);
      syncLyrics(t);
    });
    musicAudio.addEventListener("ended", () => {
      setMusicPlaying(false);
      if (playlistIdx < playlist.length - 1) {
        playlistIdx++;
        loadTrack(playlistIdx, true);
      }
    });
  }

  musicPlayBtn?.addEventListener("click", () => setMusicPlaying(!musicPlaying));
  musicPrevBtn?.addEventListener("click", async () => {
    if (systemTrackActive) { await controlSystemMusic("previous"); return; }
    if (playlistIdx > 0) { playlistIdx--; loadTrack(playlistIdx, musicPlaying); }
    else if (musicAudio) musicAudio.currentTime = 0;
  });
  musicNextBtn?.addEventListener("click", async () => {
    if (systemTrackActive) { await controlSystemMusic("next"); return; }
    if (playlistIdx < playlist.length - 1) { playlistIdx++; loadTrack(playlistIdx, musicPlaying); }
  });
  musicLyricPrevBtn?.addEventListener("click", () => jumpLyric(-1));
  musicLyricNextBtn?.addEventListener("click", () => jumpLyric(1));
  musicVolInput?.addEventListener("input", () => {
    if (musicAudio) musicAudio.volume = parseFloat(musicVolInput.value);
  });
  musicSeek?.addEventListener("mousedown", () => { isSeeking = true; });
  musicSeek?.addEventListener("input", () => {
    if (musicTimeCur) musicTimeCur.textContent = fmtTime(parseFloat(musicSeek.value));
  });
  musicSeek?.addEventListener("change", () => {
    if (musicAudio) musicAudio.currentTime = parseFloat(musicSeek.value);
    isSeeking = false;
  });
  musicExitBtn?.addEventListener("click", closeMusicPanel);
  musicBtn?.addEventListener("click", toggleMusicPanelVisibility);

  window.addEventListener("keydown", (e) => {
    if (e.target?.tagName === "INPUT" || e.target?.tagName === "TEXTAREA" || e.target?.isContentEditable) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (systemMusicOnly) return;
    if (e.key === "m" || e.key === "M") {
      e.preventDefault();
      toggleMusicPanelVisibility();
    }
  });

  window.ellaMedia = { handle: handleMediaCommand, showVideo, controlVideo, showImage, showCamera, showMusic, controlMusic };
  window.addEventListener("ella:media", (event) => handleMediaCommand(event.detail || {}));

  // Push-to-talk：按住空格说话；Agent 正在说话时按下空格直接打断
  (() => {
    let pttHeld = false;
    const messageInput = document.getElementById("msg-input");

    window.addEventListener("keydown", (e) => {
      if (localStorage.getItem(VOICE_SPACE_PTT_KEY) === "false") return;
      if (!shouldHandlePttKeyEvent(e, messageInput)) return;
      e.preventDefault();
      if (e.repeat) return;
      if (pttHeld) return;
      pttHeld = true;
      document.body.classList.add("ptt-active");
      // 不论是否在播，stopTTS 内部已做 no-op 守卫
      try { window.stopTTS?.(); } catch {}
      window.ellaVoice?.pttStart?.();
    }, { capture: true });

    window.addEventListener("keyup", (e) => {
      const isSpace = e.code === "Space" || e.key === " " || e.key === "Spacebar";
      if (!isSpace) return;
      if (!pttHeld) return;
      pttHeld = false;
      document.body.classList.remove("ptt-active");
      e.preventDefault();
      window.ellaVoice?.pttEnd?.();
    }, { capture: true });

    // 切到后台/失焦（如点开 DevTools、切窗口）时如果还按着，强制释放 PTT，避免 mic 永远不关。
    // 关键：用 send:false —— 失焦不是"主动松手发送"，不能把没说完的半句误发出去。
    window.addEventListener("blur", () => {
      if (!pttHeld) return;
      pttHeld = false;
      document.body.classList.remove("ptt-active");
      window.ellaVoice?.pttEnd?.({ send: false });
    });
  })();

  videoBtn?.addEventListener("click", toggleVideoPanelVisibility);
  videoExitBtn?.addEventListener("click", closeAndDestroyVideo);
  imageExitBtn?.addEventListener("click", () => setImageModeActive(false));

  window.addEventListener("keydown", (e) => {
    if (e.target?.tagName === "INPUT" || e.target?.tagName === "TEXTAREA" || e.target?.isContentEditable) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "v" || e.key === "V") {
      e.preventDefault();
      toggleVideoPanelVisibility();
    }
    // H key: toggle hotspot mode
    if (e.key === "h" || e.key === "H") {
      e.preventDefault();
      toggleHotspot();
    }
  });
}
