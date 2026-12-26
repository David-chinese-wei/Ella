import { createMarkdownBody } from "./markdown.js";
import { getUiClientId } from "./api-client.js";
import { formatDateTime, t, translateUiText } from "./i18n/index.js";
import { clientRequestPerformance } from "./request-performance.js";
import { friendlyToolName, friendlyToolIcon, formatToolDetail } from "./thought-stream.js";

async function postTimedMessage(url, payload, prepareStartedAt) {
  const serializeStartedAt = performance.now();
  const body = JSON.stringify(payload);
  const dispatchAt = performance.now();
  const clientPrepareMs = serializeStartedAt - prepareStartedAt;
  const clientSerializeMs = dispatchAt - serializeStartedAt;
  if (url.endsWith("/message")) {
    clientRequestPerformance.begin(payload.client_message_id, prepareStartedAt);
    clientRequestPerformance.dispatched(payload);
  }
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Ella-Client-Prepare-Ms": clientPrepareMs.toFixed(3),
      "X-Ella-Client-Serialize-Ms": clientSerializeMs.toFixed(3),
    },
    body,
  });
  clientRequestPerformance.accepted({
    client_message_id: payload.client_message_id,
    request_id: response.headers.get("X-Ella-Request-ID"),
  });
  // POST acknowledgement is distinct from a model token. No message content,
  // paths, or credentials are included in this diagnostic record.
  console.info("[performance-client]", {
    requestId: response.headers.get("X-Ella-Request-ID"),
    clientPrepareMs: Math.round(clientPrepareMs * 100) / 100,
    clientSerializeMs: Math.round(clientSerializeMs * 100) / 100,
    dispatchToAcceptedHeadersMs: Math.round((performance.now() - dispatchAt) * 100) / 100,
  });
  return response;
}

// 把数据库/事件里的细粒度 channel 名转成 UI 友好的简化标签
export function friendlyChannelLabel(channel) {
  if (!channel) return "";
  const c = String(channel).toUpperCase();
  if (c === "WECHAT_CLAWBOT" || c === "WECHAT_OFFICIAL" || c === "WECHAT") return "WeChat";
  if (c === "WECOM") return "WeCom";
  if (c === "DISCORD") return "Discord";
  if (c === "FEISHU") return "Feishu";
  return "";
}

export function shouldAttachSystemScreenshot() {
  return false;
}

// 中文、日文等输入法确认候选时也会产生 Enter keydown。macOS 上 Chromium
// 通常通过 isComposing 标记它，部分输入法/版本则只暴露 keyCode 229。
export function isImeComposing(event, compositionActive = false) {
  return Boolean(
    compositionActive
    || event?.isComposing
    || event?.keyCode === 229
    || event?.which === 229
  );
}

export function initChat({
  apiBase,
  historyPageSize,
  activationWarmupKey,
  getAgentName,
  defaultInputPlaceholder,
  isSpacePttEnabled = () => true,
  onUserMessage = null,
  openSettings = null,
  openFile = null,
  toast = null,
} = {}) {
  const CHAT_PIN_STORAGE_KEY = "ella-chat-pinned";
  const chatHistory = document.getElementById("chat-history");
  const chatMessages = document.getElementById("chat-messages");
  const msgInput = document.getElementById("msg-input");
  const chatArea = document.getElementById("chat-area");
  const chatPinButton = document.getElementById("chat-pin-button");
  const sendBtn = document.getElementById("send-btn");
  const attachBtn = document.getElementById("attach-btn");
  const attachInput = document.getElementById("attach-input");
  const pasteAttachments = document.getElementById("paste-attachments");
  const dropOverlay = document.getElementById("chat-drop-overlay");

  let inputLocked = false;
  const pendingLocalSends = new Set();
  const pendingPastedImages = [];
  // 拖拽/选择的文件先暂存在输入框上方，与文本同轮一起发送（像 Codex/OpenCode）
  const pendingFileAttachments = [];
  let closeTimer = null;
  let chatPinned = false;
  let hasPendingJarvisMessage = false;
  let pendingMessageDismissed = false;
  let compositionActive = false;
  let liveEl = null;  // 正在流式输出的 jarvis 气泡（边收 token 边重渲染），message 事件到达后定稿
  let audioCtx = null;
  let audioUnlocked = false;
  let warmupTimer = null;
  let historySyncPromise = null;
  let olderHistoryPromise = null;
  let historyInitialized = false;
  let oldestHistoryId = "";
  let hasOlderHistory = true;
  const renderedMessageIds = new Set();
  const pendingClientMessages = new Map();
  let currentToolGroup = null;  // 当前轮的工具调用折叠组（下一条聊天消息出现前归并到这里）
  const pendingToolCalls = [];  // 已开始执行（tool_executing）但还没返回结果（tool_call）的占位行
  let fileCardOpenHandler = null;  // { openFile } 由 initChat 外部注入（走 Electron shell.openPath，优先）
  let fileCardToastHandler = null;
  let currentThinking = null;   // 当前轮思考折叠区（.msg-thinking），与正文气泡严格分离
  const currentFileCardPaths = new Set();  // 当前轮已渲染文件卡片（按轮去重）
  if (typeof openFile === "function") fileCardOpenHandler = openFile;
  if (typeof toast === "function") fileCardToastHandler = toast;
  const recentRenderedKeys = new Map();
  const RENDER_DEDUPE_TTL_MS = 2 * 60 * 1000;
  const CHAT_BOTTOM_THRESHOLD_PX = 32;

  const PUSH_TO_TALK_PLACEHOLDER = t("shell.holdSpace");
  const MAX_PASTED_IMAGES = 8;
  const MAX_PASTED_IMAGE_BYTES = 12 * 1024 * 1024;
  const MAX_DROPPED_RESOURCES = 8;
  const MAX_DROPPED_RESOURCE_BYTES = 20 * 1024 * 1024;
  const MAX_DROPPED_RESOURCE_TOTAL_BYTES = 40 * 1024 * 1024;

  function normalizeMessageId(value) {
    if (value === undefined || value === null || value === "") return "";
    return String(value);
  }

  function renderedKey(role, text, label) {
    const cleanText = String(text || "").replace(/\s+/g, " ").trim();
    if (!cleanText) return "";
    return `${role || ""}\n${label || ""}\n${cleanText}`;
  }

  function pruneRenderedKeys(now = Date.now()) {
    for (const [key, ts] of recentRenderedKeys) {
      if (now - ts > RENDER_DEDUPE_TTL_MS) recentRenderedKeys.delete(key);
    }
  }

  function isNearChatBottom() {
    const distance = chatMessages.scrollHeight - chatMessages.clientHeight - chatMessages.scrollTop;
    return distance <= CHAT_BOTTOM_THRESHOLD_PX;
  }

  function scrollChatToBottomIfFollowing(wasNearBottom) {
    if (wasNearBottom) chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  function claimRenderedMessage({ messageId, role, text, label, source = "event", dedupe = true } = {}) {
    const id = normalizeMessageId(messageId);
    const now = Date.now();
    pruneRenderedKeys(now);
    if (id && renderedMessageIds.has(id)) return false;
    const key = renderedKey(role, text, label);
    const allowContentDedupe = source === "history" || !id;
    if (dedupe && allowContentDedupe && key && recentRenderedKeys.has(key)) {
      if (id) renderedMessageIds.add(id);
      return false;
    }
    if (id) renderedMessageIds.add(id);
    if (key && (!id || dedupe === false)) recentRenderedKeys.set(key, now);
    return true;
  }

  // 多行输入：每次内容变化时把高度重置为内容实际高度（上限由 CSS max-height 接管、超出后内部滚动）。
  function autoGrowInput() {
    msgInput.style.height = "auto";
    msgInput.style.height = msgInput.scrollHeight + "px";
  }

  // 聚焦输入框时提示发消息，未聚焦时提示语音输入
  function idlePlaceholder() {
    return document.activeElement === msgInput || !isSpacePttEnabled()
      ? defaultInputPlaceholder()
      : PUSH_TO_TALK_PLACEHOLDER;
  }

  function formatMessageTime(timestamp) {
    const date = timestamp ? new Date(timestamp) : new Date();
    if (!Number.isFinite(date.getTime())) return "";
    return formatDateTime(date, { hour: "2-digit", minute: "2-digit", hour12: false });
  }

  function parseResourceMetadata(value) {
    if (Array.isArray(value)) return value.filter(item => item && typeof item === "object");
    try {
      const parsed = JSON.parse(String(value || ""));
      return Array.isArray(parsed) ? parsed.filter(item => item && typeof item === "object") : [];
    } catch {
      return [];
    }
  }

  function formatResourceBytes(value) {
    const bytes = Math.max(0, Number(value) || 0);
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  }

  function resourceExtension(name = "") {
    const match = String(name || "").match(/\.([a-z0-9]{1,8})$/i);
    return (match?.[1] || "FILE").toUpperCase();
  }

  // 文件类型图标：按扩展名映射到 { icon, color }。图片类返回 isImage=true，直接显示缩略图。
  // 未知类型统一显示 ❓ 问号图标。
  const FILE_ICON_MAP = {
    MD: { icon: "📝", color: "#38bdf8" },
    MARKDOWN: { icon: "📝", color: "#38bdf8" },
    TXT: { icon: "📄", color: "#94a3b8" },
    LOG: { icon: "📄", color: "#94a3b8" },
    JSON: { icon: "{ }", color: "#fbbf24" },
    YAML: { icon: "≡", color: "#fbbf24" },
    YML: { icon: "≡", color: "#fbbf24" },
    XML: { icon: "<>", color: "#fb923c" },
    CSV: { icon: "▦", color: "#34d399" },
    XLS: { icon: "📗", color: "#34d399" },
    XLSX: { icon: "📗", color: "#34d399" },
    DOC: { icon: "📘", color: "#60a5fa" },
    DOCX: { icon: "📘", color: "#60a5fa" },
    PPT: { icon: "📊", color: "#f97316" },
    PPTX: { icon: "📊", color: "#f97316" },
    PDF: { icon: "📕", color: "#f87171" },
    ZIP: { icon: "📦", color: "#a78bfa" },
    RAR: { icon: "📦", color: "#a78bfa" },
    "7Z": { icon: "📦", color: "#a78bfa" },
    TAR: { icon: "📦", color: "#a78bfa" },
    GZ: { icon: "📦", color: "#a78bfa" },
    JS: { icon: "JS", color: "#facc15" },
    JSX: { icon: "JS", color: "#facc15" },
    TS: { icon: "TS", color: "#60a5fa" },
    TSX: { icon: "TS", color: "#60a5fa" },
    PY: { icon: "Py", color: "#38bdf8" },
    SH: { icon: "›_", color: "#4ade80" },
    BASH: { icon: "›_", color: "#4ade80" },
    HTML: { icon: "</>", color: "#fb923c" },
    CSS: { icon: "#", color: "#818cf8" },
    MP3: { icon: "🎵", color: "#f472b6" },
    WAV: { icon: "🎵", color: "#f472b6" },
    FLAC: { icon: "🎵", color: "#f472b6" },
    MP4: { icon: "🎬", color: "#c084fc" },
    WEBM: { icon: "🎬", color: "#c084fc" },
    MOV: { icon: "🎬", color: "#c084fc" },
    APK: { icon: "📱", color: "#4ade80" },
    EXE: { icon: "⚙", color: "#94a3b8" },
  }
  const IMAGE_EXTS = new Set(["PNG", "JPG", "JPEG", "GIF", "WEBP", "SVG", "BMP", "ICO", "AVIF"]);
  function fileTypeInfo(name = "", mime = "") {
    const ext = resourceExtension(name);
    if (IMAGE_EXTS.has(ext) || String(mime || "").startsWith("image/")) {
      return { isImage: true, ext };
    }
    const hit = FILE_ICON_MAP[ext];
    return hit ? { ...hit, ext } : { icon: "❓", color: "#94a3b8", ext };
  }

  function resourceStateText(state = "pending", detail = "") {
    if (state === "uploading") return t("shell.resourceUploading");
    if (state === "consumed") return t("shell.resourceConsumed");
    if (state === "failed") return detail || t("shell.resourceFailed");
    return t("shell.resourcePending");
  }

  function createResourceMessageBody(resources = [], state = "pending", detail = "") {
    const body = document.createElement("div");
    body.className = "chat-resource-body";
    const list = document.createElement("div");
    list.className = "chat-resource-list";

    resources.forEach(resource => {
      const item = document.createElement("div");
      item.className = "chat-resource-item";
      item.setAttribute("role", "button");
      item.tabIndex = 0;
      const resourcePath = String(resource.workspacePath || resource.path || resource.url || resource.preview_url || "");
      const openResource = () => {
        if (!resourcePath) return;
        const handler = readFileCardOpenHandler();
        if (handler) {
          Promise.resolve(handler(resourcePath)).catch(err => showFileToast(err?.message || String(err)));
        } else {
          window.open(`${apiBase}/file-viewer?path=${encodeURIComponent(resourcePath)}`, "_blank", "noopener");
        }
      };
      item.addEventListener("click", openResource);
      item.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openResource();
        }
      });

      const typeInfo = fileTypeInfo(resource.name, resource.mime);
      if (typeInfo.isImage) {
        const image = document.createElement("img");
        image.className = "chat-resource-thumb";
        image.src = String(resource.preview_url || resource.url || "");
        image.alt = String(resource.name || "image");
        image.draggable = false;
        // 图片 URL 缺失时兜底显示图片类型图标
        image.onerror = () => {
          const fallback = document.createElement("span");
          fallback.className = "chat-resource-icon";
          fallback.style.setProperty("--file-icon-color", "#38bdf8");
          fallback.textContent = "🖼";
          image.replaceWith(fallback);
        };
        item.appendChild(image);
      } else {
        const icon = document.createElement("span");
        icon.className = "chat-resource-icon";
        icon.style.setProperty("--file-icon-color", typeInfo.color);
        if (typeInfo.icon === "❓") icon.classList.add("is-unknown");
        icon.textContent = typeInfo.icon;
        icon.title = typeInfo.ext;
        item.appendChild(icon);
      }

      const copy = document.createElement("span");
      copy.className = "chat-resource-copy";
      const name = document.createElement("span");
      name.className = "chat-resource-name";
      name.textContent = String(resource.name || "resource");
      name.title = name.textContent;
      const resourceDetail = document.createElement("span");
      resourceDetail.className = "chat-resource-detail";
      resourceDetail.textContent = [
        String(resource.mime || "").replace(/^application\//, ""),
        formatResourceBytes(resource.size),
      ].filter(Boolean).join(" · ");
      copy.append(name, resourceDetail);
      item.appendChild(copy);
      list.appendChild(item);
    });

    const status = document.createElement("div");
    status.className = "chat-resource-state";
    const inWorkspace = resources.some(item => item.workspacePath);
    status.textContent = [
      resourceStateText(state, detail),
      inWorkspace ? "已存入当前工作空间" : "",
    ].filter(Boolean).join(" · ");
    body.append(list, status);
    return body;
  }

  function setComposerLocked(locked, reason = "") {
    inputLocked = locked;
    msgInput.disabled = locked;
    sendBtn.disabled = locked;
    msgInput.placeholder = locked ? (reason || t("shell.systemPreparing")) : idlePlaceholder();
  }

  function releaseWarmupLock() {
    if (warmupTimer) {
      clearTimeout(warmupTimer);
      warmupTimer = null;
    }
    try { sessionStorage.removeItem(activationWarmupKey); } catch {}
    setComposerLocked(false);
  }

  function applyActivationWarmupLock() {
    let until = 0;
    try {
      until = Number(sessionStorage.getItem(activationWarmupKey) || 0);
    } catch {}

    const remaining = until - Date.now();
    if (remaining <= 0) {
      releaseWarmupLock();
      return;
    }

    const seconds = Math.max(1, Math.ceil(remaining / 1000));
    setComposerLocked(true, t("format.warmup", { seconds }));
    if (warmupTimer) clearTimeout(warmupTimer);
    warmupTimer = setTimeout(releaseWarmupLock, remaining);
  }

  function isHoveringChat() {
    return chatArea.matches(":hover") || chatHistory.matches(":hover") || chatMessages.matches(":hover");
  }

  function readPinnedPreference() {
    try { return localStorage.getItem(CHAT_PIN_STORAGE_KEY) === "1"; } catch { return false; }
  }

  function setChatPinned(pinned, { persist = true } = {}) {
    chatPinned = Boolean(pinned);
    chatArea.classList.toggle("chat-pinned", chatPinned);
    chatPinButton?.setAttribute("aria-pressed", String(chatPinned));
    chatPinButton?.setAttribute("aria-label", chatPinned ? t("shell.unpinChat") : t("shell.pinChat"));
    if (chatPinButton) chatPinButton.title = chatPinned ? t("shell.unpin") : t("shell.pinChat");
    if (persist) {
      try { localStorage.setItem(CHAT_PIN_STORAGE_KEY, chatPinned ? "1" : "0"); } catch {}
    }
    if (chatPinned) {
      if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
      chatHistory.classList.add("open");
      chatArea.classList.remove("wc-collapsed", "ty-collapsed");
    }
    window.dispatchEvent(new CustomEvent("ella:chat-pin", {
      detail: { pinned: chatPinned },
    }));
  }

  function ensureAudioContext() {
    if (!audioCtx) {
      if (!audioUnlocked) return null;  // Don't create before a user gesture — avoids Chrome autoplay warning
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      try { audioCtx = new AudioCtx(); } catch { return null; }
    }
    return audioCtx;
  }

  function unlockAudioOnFirstGesture() {
    const unlock = () => {
      if (audioUnlocked) return;
      audioUnlocked = true;
      // Create/resume AudioContext only after the first user gesture — avoids Chrome autoplay policy warning
      const ctx = ensureAudioContext();
      if (ctx && ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      window.removeEventListener("touchstart", unlock, true);
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    window.addEventListener("touchstart", unlock, true);
  }

  async function playJarvisAlert() {
    // 消息提示音已取消：很多用户在深夜处理工作，不希望任何声音打扰（含文本回复与语音识别后的回复）。
    // 这里直接返回，让两个调用点（普通消息 / 流式直播气泡）静默。TTS 朗读不受影响。
    return;
    // eslint-disable-next-line no-unreachable
    const ctx = ensureAudioContext();
    if (!ctx) return;
    try { if (ctx.state === "suspended") await ctx.resume(); } catch { return; }
    if (ctx.state !== "running") return;
    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.3, now + 0.02);
    master.gain.exponentialRampToValueAtTime(0.18, now + 0.28);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.6);
    master.connect(ctx.destination);

    const oscA = ctx.createOscillator();
    oscA.type = "sine";
    oscA.frequency.setValueAtTime(740, now);
    oscA.frequency.exponentialRampToValueAtTime(880, now + 0.18);
    oscA.connect(master);

    const oscB = ctx.createOscillator();
    oscB.type = "triangle";
    oscB.frequency.setValueAtTime(1110, now + 0.12);
    oscB.frequency.exponentialRampToValueAtTime(1320, now + 0.34);
    oscB.connect(master);

    oscA.start(now); oscA.stop(now + 0.32);
    oscB.start(now + 0.12); oscB.stop(now + 0.5);

    oscA.addEventListener("ended", () => oscA.disconnect(), { once: true });
    oscB.addEventListener("ended", () => oscB.disconnect(), { once: true });
    setTimeout(() => master.disconnect(), 700);
  }

  function isTyping() {
    return document.activeElement === msgInput || msgInput.value.trim().length > 0
      || pendingPastedImages.length > 0 || pendingFileAttachments.length > 0;
  }

  async function fetchChatHistory({ beforeId = "" } = {}) {
    try {
      const url = new URL("/conversations", `${apiBase}/`);
      url.searchParams.set("limit", String(historyPageSize));
      if (beforeId) url.searchParams.set("before_id", String(beforeId));
      const res = await fetch(url);
      if (!res.ok) return null;
      const rows = await res.json();
      if (!Array.isArray(rows)) return null;
      const messages = rows
        .filter(r => r && (r.role === "user" || r.role === "jarvis") && typeof r.content === "string")
        .map(r => {
          // 外部渠道判定：channel 非空且不是本地（TUI/API），或 from_id 仍带外部前缀（兼容历史数据）
          const channel = (r.channel || "").toUpperCase();
          if (r.role === "user" && channel === "RESOURCE") {
            return {
              role: "user",
              text: r.content,
              label: t("shell.resourceLabel"),
              messageId: r.id,
              timestamp: r.timestamp,
              channel,
              resources: parseResourceMetadata(r.resource_metadata || r.resourceMetadata),
              resourceState: r.resource_state || r.resourceState || "pending",
            };
          }
          const isExternal =
            r.role === "user"
            && ((channel && channel !== "TUI" && channel !== "API" && channel !== "SYSTEM" && channel !== "REMINDER" && channel !== "APP_SIGNAL" && channel !== "VOICE" && channel !== "语音识别")
                || /^(wechat|discord|feishu|wecom):/i.test(r.from_id || ""));
          if (isExternal) {
            const label = friendlyChannelLabel(r.channel) || r.from_id;
            return { role: "external", text: r.content, label, messageId: r.id, timestamp: r.timestamp };
          }
          return { role: r.role, text: r.content, messageId: r.id, timestamp: r.timestamp, channel };
        });
      return { messages, rowCount: rows.length };
    } catch { return null; }
  }

  function openChat(autoClose = false) {
    chatHistory.classList.add("open");
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    if (autoClose && (!hasPendingJarvisMessage || pendingMessageDismissed) && !isTyping()) scheduleClose(4500);
  }

  function closeChat() {
    if (chatPinned || (hasPendingJarvisMessage && !pendingMessageDismissed) || isTyping() || isHoveringChat()) return;
    chatHistory.classList.remove("open");
  }

  function scheduleClose(ms = 100) {
    if (chatPinned || (hasPendingJarvisMessage && !pendingMessageDismissed) || isTyping() || isHoveringChat()) return;
    if (closeTimer) clearTimeout(closeTimer);
    closeTimer = setTimeout(closeChat, ms);
  }

  function addMsg(role, text, options = {}) {
    const {
      alert = role === "jarvis",
      pending = true,
      label,
      messageId,
      clientMessageId,
      source = "event",
      dedupe = true,
      forceScroll = false,
      prepend = false,
      timestamp = null,
      channel = "",
      resources = [],
      resourceState = "",
      resourceDetail = "",
      resourceText = "",
      transient = false,
    } = options;
    const isResourceMessage = String(channel || "").toUpperCase() === "RESOURCE" || resources.length > 0;
    const defaultLabel = isResourceMessage
      ? t("shell.resourceLabel")
      : (role === "user" ? "You" : role === "jarvis" ? getAgentName() : "Peer");
    const labelText = label || defaultLabel;
    if (!claimRenderedMessage({ messageId, role, text, label: labelText, source, dedupe })) return false;
    const shouldScrollToBottom = !prepend && (forceScroll || isNearChatBottom());
    const div = document.createElement("div");
    div.className = `msg msg-${role}`;
    if (isResourceMessage) {
      div.classList.add("msg-resource");
      div.dataset.resourceState = resourceState || "pending";
      div.dataset.resourcePreview = JSON.stringify(resources);
    }
    const normalizedId = normalizeMessageId(messageId);
    if (normalizedId) div.dataset.messageId = normalizedId;
    const normalizedClientMessageId = normalizeMessageId(clientMessageId);
    if (normalizedClientMessageId) {
      div.dataset.clientMessageId = normalizedClientMessageId;
      pendingClientMessages.set(normalizedClientMessageId, div);
    }
    const meta = document.createElement("span");
    meta.className = "msg-meta";
    const labelSpan = document.createElement("span");
    labelSpan.className = "msg-label";
    labelSpan.textContent = labelText;
    meta.appendChild(labelSpan);
    const timeSpan = document.createElement("time");
    timeSpan.className = "msg-time";
    timeSpan.dateTime = timestamp || new Date().toISOString();
    timeSpan.textContent = formatMessageTime(timestamp);
    if (timestamp) timeSpan.title = formatDateTime(timestamp, {
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    });
    meta.appendChild(timeSpan);
    div.appendChild(meta);
    if (isResourceMessage) {
      // 只在同轮发送时渲染用户输入文本；历史资源消息的 markdown 正文不渲染，避免原图溢出
      if (resourceText && String(resourceText).trim()) div.appendChild(createMarkdownBody(resourceText));
      div.appendChild(createResourceMessageBody(resources, resourceState || "pending", resourceDetail));
    } else {
      div.appendChild(createMarkdownBody(text));
    }
    if (prepend) chatMessages.insertBefore(div, chatMessages.firstChild);
    else chatMessages.appendChild(div);
    if (!prepend) startNewChatRound();

    // 操作回执类临时气泡（如「粒子云窗口已打开」）：约 2 秒后淡出并移除，
    // 不常驻聊天记录。仅对 source!=history 的实时消息生效。
    if (transient && source !== "history") {
      div.classList.add("msg-transient");
      setTimeout(() => {
        div.classList.add("msg-transient-out");
        setTimeout(() => {
          if (div.parentElement) div.remove();
          renderedMessageIds.delete(normalizeMessageId(messageId));
        }, 420);
      }, 2000);
    }

    // 历史渲染不应改变“有新回复待查看”等实时会话状态。
    if (source !== "history") {
      if (role === "jarvis") {
        hasPendingJarvisMessage = pending;
        pendingMessageDismissed = !pending;
        if (alert) playJarvisAlert();
        if (pending) openChat();
      } else if (role === "user") {
        hasPendingJarvisMessage = false;
        pendingMessageDismissed = false;
      }
    }

    if (!prepend) scrollChatToBottomIfFollowing(shouldScrollToBottom);
    return div;
  }

  function reconcileSentMessage(clientMessageId, conversationId) {
    const clientId = normalizeMessageId(clientMessageId);
    if (!clientId) return false;
    const element = pendingClientMessages.get(clientId)
      || chatMessages.querySelector(`[data-client-message-id="${CSS.escape(clientId)}"]`);
    if (!element) return false;
    const messageId = normalizeMessageId(conversationId);
    if (messageId) {
      element.dataset.messageId = messageId;
      renderedMessageIds.add(messageId);
    }
    pendingClientMessages.delete(clientId);
    return true;
  }

  function updateResourceMessageElement(element, {
    resources = null,
    state = "pending",
    detail = "",
    conversationId = "",
  } = {}) {
    if (!element) return false;
    const previousResources = parseResourceMetadata(element.dataset.resourcePreview || "[]");
    if (resources) {
      for (const resource of previousResources) {
        if (String(resource.preview_url || "").startsWith("blob:")) {
          try { URL.revokeObjectURL(resource.preview_url); } catch {}
        }
      }
    }
    const nextResources = resources || previousResources;
    element.classList.add("msg-resource");
    element.dataset.resourceState = state;
    element.dataset.resourcePreview = JSON.stringify(nextResources);
    if (conversationId) {
      element.dataset.messageId = normalizeMessageId(conversationId);
      renderedMessageIds.add(normalizeMessageId(conversationId));
    }
    element.querySelector(".chat-resource-body")?.replaceWith(
      createResourceMessageBody(nextResources, state, detail),
    );
    return true;
  }

  function reconcileResourceMessage(clientMessageId, conversationId, resources = [], state = "pending") {
    const clientId = normalizeMessageId(clientMessageId);
    const element = pendingClientMessages.get(clientId)
      || (clientId ? chatMessages.querySelector(`[data-client-message-id="${CSS.escape(clientId)}"]`) : null);
    if (!element) return false;
    pendingClientMessages.delete(clientId);
    return updateResourceMessageElement(element, {
      resources,
      state,
      conversationId,
    });
  }

  function markResourceMessagesConsumed(ids = []) {
    for (const id of Array.isArray(ids) ? ids : []) {
      const normalized = normalizeMessageId(id);
      if (!normalized) continue;
      const element = chatMessages.querySelector(`[data-message-id="${CSS.escape(normalized)}"]`);
      if (element?.classList.contains("msg-resource")) {
        updateResourceMessageElement(element, { state: "consumed" });
      }
    }
  }

  // 切换工作空间 / 任务后调用：清空当前渲染与所有去重状态，避免旧上下文消息残留、
  // 以及新空间消息被 renderedMessageIds / recentRenderedKeys 误判为重复而丢弃。
  function resetForContextSwitch() {
    // 中止进行中的历史拉取，避免旧空间的异步结果回填到新空间。
    historySyncPromise = null;
    olderHistoryPromise = null;
    historyInitialized = false;
    oldestHistoryId = "";
    hasOlderHistory = true;
    // 清空已渲染消息 DOM（保守：只删除消息气泡，保留静态子节点）。
    chatMessages.querySelectorAll(".msg").forEach(node => node.remove());
    // 清空去重与挂起状态。
    renderedMessageIds.clear();
    recentRenderedKeys.clear();
    pendingClientMessages.clear();
    if (liveEl) { liveEl.remove(); liveEl = null; }
    hasPendingJarvisMessage = false;
    pendingMessageDismissed = false;
    // 滚动回顶部，等待新上下文历史填充。
    chatMessages.scrollTop = 0;
    startNewChatRound();
  }

  function restoreChatHistory() {
    if (historySyncPromise) return historySyncPromise;
    historySyncPromise = fetchChatHistory().then(page => {
      if (!page) return [];
      const { messages, rowCount } = page;
      messages.forEach(i => addMsg(i.role, i.text, {
        persist: false,
        alert: false,
        pending: false,
        label: i.label,
        messageId: i.messageId,
        source: "history",
        timestamp: i.timestamp,
        channel: i.channel,
        resources: i.resources || [],
        resourceState: i.resourceState || "",
      }));
      if (!historyInitialized || !oldestHistoryId) {
        oldestHistoryId = normalizeMessageId(messages[0]?.messageId);
        hasOlderHistory = rowCount >= historyPageSize;
      }
      historyInitialized = true;
      if (messages.length) {
        pendingMessageDismissed = true;
      }
      return messages;
    }).finally(() => {
      historySyncPromise = null;
    });
    return historySyncPromise;
  }

  function loadOlderHistory() {
    if (olderHistoryPromise || !historyInitialized || !hasOlderHistory || !oldestHistoryId) {
      return olderHistoryPromise || Promise.resolve([]);
    }
    const beforeId = oldestHistoryId;
    olderHistoryPromise = fetchChatHistory({ beforeId }).then(page => {
      if (!page) return [];
      const { messages, rowCount } = page;
      if (!messages.length) {
        hasOlderHistory = false;
        return [];
      }

      const previousScrollTop = chatMessages.scrollTop;
      const previousScrollHeight = chatMessages.scrollHeight;
      const anchor = chatMessages.firstElementChild;
      const previousAnchorTop = anchor?.getBoundingClientRect().top ?? 0;
      for (let index = messages.length - 1; index >= 0; index -= 1) {
        const item = messages[index];
        addMsg(item.role, item.text, {
          persist: false,
          alert: false,
          pending: false,
          label: item.label,
          messageId: item.messageId,
          source: "history",
          prepend: true,
          timestamp: item.timestamp,
          channel: item.channel,
          resources: item.resources || [],
          resourceState: item.resourceState || "",
        });
      }
      oldestHistoryId = normalizeMessageId(messages[0]?.messageId) || oldestHistoryId;
      hasOlderHistory = rowCount >= historyPageSize;
      const addedHeight = chatMessages.scrollHeight - previousScrollHeight;
      chatMessages.scrollTop = previousScrollTop + addedHeight;
      if (anchor) {
        const remainingShift = anchor.getBoundingClientRect().top - previousAnchorTop;
        if (remainingShift) chatMessages.scrollTop += remainingShift;
      }
      return messages;
    }).finally(() => {
      olderHistoryPromise = null;
    });
    return olderHistoryPromise;
  }

  chatMessages.addEventListener("scroll", () => {
    if (chatMessages.scrollTop <= 48) loadOlderHistory();
  }, { passive: true });

  // text 显式传入时直接发送、不经过输入框（语音识别用：voice 完全不在 msg-input 留草稿）；
  // 不传 text 则保持原行为，从输入框读取并清空。
  function newClientMessageId() {
    const cryptoObj = globalThis.crypto;
    if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();
    const rand = Math.random().toString(36).slice(2, 10);
    return `local-${Date.now().toString(36)}-${rand}`;
  }

  function localSendKey(channel, text, attachments = [], stagedFiles = []) {
    const mediaKey = [
      ...attachments.map(item => `${item.id || ""}:${item.name || ""}:${String(item.data_url || "").length}`),
      ...stagedFiles.map(item => `file:${item.name || ""}:${item.size || 0}`),
    ].join("|");
    return `${String(channel || "TUI").toUpperCase()}\n${String(text || "").trim()}\n${mediaKey}`;
  }

  function safeMarkdownAlt(value, fallback = "image") {
    return String(value || fallback).replace(/[\]\r\n]/g, " ").trim() || fallback;
  }

  function markdownImage(dataUrl, alt = "image") {
    return `![${safeMarkdownAlt(alt)}](${dataUrl})`;
  }

  function appendAttachmentMarkdown(content = "", attachments = []) {
    const images = attachments
      .filter(item => item?.data_url)
      .map(item => markdownImage(item.data_url, item.alt || item.name || "image"));
    return [images.join("\n"), String(content || "").trim()].filter(Boolean).join("\n\n");
  }

  function imageExtFromMime(mime = "") {
    const type = String(mime || "").split(";")[0].trim().toLowerCase();
    if (type === "image/jpeg" || type === "image/jpg") return ".jpg";
    if (type === "image/gif") return ".gif";
    if (type === "image/webp") return ".webp";
    if (type === "image/bmp") return ".bmp";
    return ".png";
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || new Error("failed to read pasted image"));
      reader.readAsDataURL(file);
    });
  }

  function collectClipboardImageFiles(event) {
    const data = event.clipboardData;
    if (!data) return [];
    const files = [];
    const seen = new Set();
    const pushFile = (file) => {
      if (!file || !String(file.type || "").startsWith("image/")) return;
      const key = `${file.name || ""}:${file.type || ""}:${file.size || 0}:${file.lastModified || 0}`;
      if (seen.has(key)) return;
      seen.add(key);
      files.push(file);
    };

    for (const item of Array.from(data.items || [])) {
      if (item?.kind === "file" && String(item.type || "").startsWith("image/")) {
        pushFile(item.getAsFile());
      }
    }
    for (const file of Array.from(data.files || [])) pushFile(file);
    return files;
  }

  // 收集剪贴板里的所有文件（含非图片），供粘贴文件分流使用。
  function collectClipboardFiles(event) {
    const data = event?.clipboardData;
    if (!data) return [];
    const files = [];
    const seen = new Set();
    const pushFile = (file) => {
      if (!file) return;
      const key = `${file.name || ""}:${file.type || ""}:${file.size || 0}:${file.lastModified || 0}`;
      if (seen.has(key)) return;
      seen.add(key);
      files.push(file);
    };
    for (const item of Array.from(data.items || [])) {
      if (item?.kind === "file") {
        const file = item.getAsFile();
        pushFile(file);
      }
    }
    for (const file of Array.from(data.files || [])) pushFile(file);
    return files;
  }

  function renderPastedImages() {
    if (!pasteAttachments) return;
    pasteAttachments.replaceChildren();
    const total = pendingPastedImages.length + pendingFileAttachments.length;
    pasteAttachments.hidden = total === 0;
    pendingPastedImages.forEach((item, index) => {
      const shell = document.createElement("div");
      shell.className = "paste-attachment";

      const img = document.createElement("img");
      img.src = item.data_url;
      img.alt = item.alt || "pasted image";
      img.draggable = false;
      shell.appendChild(img);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "paste-attachment-remove";
      remove.setAttribute("aria-label", "Remove image");
      remove.title = "Remove image";
      remove.textContent = "\u00d7";
      remove.addEventListener("click", (event) => {
        event.preventDefault();
        pendingPastedImages.splice(index, 1);
        renderPastedImages();
        try { msgInput.focus(); } catch {}
      });
      shell.appendChild(remove);

      pasteAttachments.appendChild(shell);
    });

    pendingFileAttachments.forEach((item, index) => {
      const shell = document.createElement("div");
      shell.className = "paste-attachment paste-file-attachment";
      const typeInfo = fileTypeInfo(item.name, item.mime);
      if (typeInfo.isImage && item.preview_url) {
        const img = document.createElement("img");
        img.src = item.preview_url;
        img.alt = item.name;
        img.draggable = false;
        shell.appendChild(img);
      } else {
        const icon = document.createElement("span");
        icon.className = "paste-file-icon";
        icon.style.setProperty("--file-icon-color", typeInfo.color);
        icon.textContent = typeInfo.icon;
        shell.appendChild(icon);
      }
      const copy = document.createElement("span");
      copy.className = "paste-file-copy";
      const name = document.createElement("span");
      name.className = "paste-file-name";
      name.textContent = item.name;
      name.title = item.name;
      const size = document.createElement("span");
      size.className = "paste-file-size";
      size.textContent = formatResourceBytes(item.size);
      copy.append(name, size);
      shell.appendChild(copy);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "paste-attachment-remove";
      remove.setAttribute("aria-label", `移除 ${item.name}`);
      remove.title = "移除附件";
      remove.textContent = "\u00d7";
      remove.addEventListener("click", (event) => {
        event.preventDefault();
        const [removed] = pendingFileAttachments.splice(index, 1);
        if (removed && String(removed.preview_url || "").startsWith("blob:")) {
          try { URL.revokeObjectURL(removed.preview_url); } catch {}
        }
        renderPastedImages();
        try { msgInput.focus(); } catch {}
      });
      shell.appendChild(remove);
      pasteAttachments.appendChild(shell);
    });
  }

  function clearPastedImages() {
    pendingPastedImages.length = 0;
    // 不在此处 revoke blob: 预览 URL：同轮发送后消息卡片的缩略图仍要引用它
    pendingFileAttachments.length = 0;
    renderPastedImages();
  }

  function snapshotPastedImages() {
    return pendingPastedImages.map(item => ({
      id: item.id,
      data_url: item.data_url,
      alt: item.alt || "pasted image",
      name: item.name || "pasted-image.png",
      source: "paste",
    }));
  }

  async function addPastedImageFiles(files = []) {
    const slots = Math.max(0, MAX_PASTED_IMAGES - pendingPastedImages.length);
    if (slots <= 0) return;
    const accepted = files
      .filter(file => {
        if (!file || file.size > MAX_PASTED_IMAGE_BYTES) {
          console.warn("[paste image] ignored oversized image");
          return false;
        }
        return true;
      })
      .slice(0, slots);
    if (!accepted.length) return;

    const images = await Promise.all(accepted.map(async (file, offset) => {
      try {
        const dataUrl = await readFileAsDataUrl(file);
        if (!/^data:image\//i.test(dataUrl)) return null;
        const ext = imageExtFromMime(file.type);
        return {
          id: newClientMessageId(),
          data_url: dataUrl,
          alt: "pasted image",
          name: file.name || `pasted-image-${pendingPastedImages.length + offset + 1}${ext}`,
        };
      } catch (error) {
        console.warn("[paste image]", error?.message || error);
        return null;
      }
    }));

    // Chromium/Electron may expose one pasted image through both clipboardData.items
    // and clipboardData.files. File metadata can differ, so dedupe after reading bytes.
    const seenDataUrls = new Set();
    for (const image of images) {
      if (!image || seenDataUrls.has(image.data_url)) continue;
      seenDataUrls.add(image.data_url);
      pendingPastedImages.push(image);
    }
    renderPastedImages();
    openChat();
  }

  function droppedFilePreview(file) {
    const mime = String(file?.type || "application/octet-stream");
    const resource = {
      name: String(file?.name || "resource"),
      mime,
      size: Number(file?.size || 0),
      kind: mime.startsWith("image/") ? "image" : "file",
    };
    if (resource.kind === "image") {
      try { resource.preview_url = URL.createObjectURL(file); } catch {}
    }
    return resource;
  }

  function addFailedResourceMessage(resources, detail) {
    const element = addMsg("user", resources.map(item => item.name).join("\n"), {
      label: t("shell.resourceLabel"),
      channel: "RESOURCE",
      resources,
      resourceState: "failed",
      resourceDetail: detail,
      dedupe: false,
      forceScroll: true,
    });
    openChat();
    return element;
  }

  // 把暂存的文件真正发到 /message/resources（同时落入当前工作空间），返回服务端资源元数据
  async function uploadStagedResourceFiles(selected = [], clientMessageId = newClientMessageId()) {
    const prepareStartedAt = performance.now();
    const resources = await Promise.all(selected.map(async file => ({
      name: file.name || "resource",
      mime: file.type || "application/octet-stream",
      size: file.size || 0,
      data_url: await readFileAsDataUrl(file),
    })));
    const response = await postTimedMessage(`${apiBase}/message/resources`, {
      from_id: "ID:000001",
      client_id: getUiClientId(),
      client_message_id: clientMessageId,
      resources,
    }, prepareStartedAt);
    let responseBody = {};
    try { responseBody = await response.json(); } catch {}
    if (!response.ok) throw new Error(responseBody.error || `HTTP ${response.status}`);
    return responseBody;
  }

  // 拖拽 / 粘贴 / 附件按钮选中的文件先暂存到输入框上方，用户可继续输入文本，点发送时同轮提交
  function stageDroppedResourceFiles(files = []) {
    const selected = Array.from(files || []).filter(file => file instanceof File);
    if (!selected.length) return;
    const slots = Math.max(0, MAX_DROPPED_RESOURCES - pendingFileAttachments.length);
    const totalBytes = [...pendingFileAttachments, ...selected]
      .reduce((sum, file) => sum + Number(file.size || 0), 0);
    if (
      selected.length > slots
      || selected.some(file => Number(file.size || 0) > MAX_DROPPED_RESOURCE_BYTES)
      || totalBytes > MAX_DROPPED_RESOURCE_TOTAL_BYTES
    ) {
      addFailedResourceMessage(selected.slice(0, MAX_DROPPED_RESOURCES).map(droppedFilePreview), t("shell.resourceTooLarge"));
      return;
    }
    for (const file of selected) {
      pendingFileAttachments.push({ file, ...droppedFilePreview(file) });
    }
    renderPastedImages();
    openChat();
    try { msgInput.focus(); } catch {}
  }

  let fileDragDepth = 0;
  let fileDragActive = false;   // 闩锁：一旦识别到文件拖拽就保持，直到 drop/dragend/看门狗复位
  let dragHideTimer = null;

  function isFileDrag(event) {
    const types = event?.dataTransfer?.types;
    // dragleave/dragover 在部分场景下 types 为空：此时用闩锁兜底
    if (types && typeof types.includes === "function" && Array.from(types).includes("Files")) return true;
    if (!types || types.length === 0) return fileDragActive;
    return false;
  }
  function isOwnedDropzone(event) {
    return Boolean(event?.target?.closest?.(".aivideo-dropzone"));
  }
  function armDragWatchdog() {
    if (dragHideTimer) clearTimeout(dragHideTimer);
    // 拖拽被系统取消（拖出窗口松开、Esc 等）时不会触发 dragleave/drop，
    // 用看门狗兜底：1.5s 内没有任何 dragover 就强制收起遮罩。
    dragHideTimer = setTimeout(() => hideDropOverlay(), 1500);
  }
  function hideDropOverlay() {
    fileDragDepth = 0;
    fileDragActive = false;
    if (dragHideTimer) { clearTimeout(dragHideTimer); dragHideTimer = null; }
    if (dropOverlay) dropOverlay.hidden = true;
  }

  window.addEventListener("dragenter", event => {
    if (isOwnedDropzone(event)) return;
    if (!isFileDrag(event)) return;
    event.preventDefault();
    fileDragActive = true;
    fileDragDepth += 1;
    if (dropOverlay) dropOverlay.hidden = false;
    armDragWatchdog();
  });
  window.addEventListener("dragover", event => {
    if (isOwnedDropzone(event)) return;
    if (!isFileDrag(event)) return;
    event.preventDefault();
    fileDragActive = true;
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    if (dropOverlay) dropOverlay.hidden = false;
    armDragWatchdog();
  });
  window.addEventListener("dragleave", event => {
    if (isOwnedDropzone(event)) return;
    if (!isFileDrag(event)) return;
    fileDragDepth = Math.max(0, fileDragDepth - 1);
    if (fileDragDepth === 0 && dropOverlay) dropOverlay.hidden = true;
  });
  window.addEventListener("drop", event => {
    if (isOwnedDropzone(event)) return;
    if (!isFileDrag(event)) return;
    event.preventDefault();
    const files = Array.from(event.dataTransfer?.files || []);
    hideDropOverlay();
    if (files.length) void stageDroppedResourceFiles(files);
  });
  // 拖拽在别处结束 / 窗口失焦时兜底复位，避免遮罩残留
  window.addEventListener("dragend", hideDropOverlay);
  window.addEventListener("blur", () => { if (fileDragActive) hideDropOverlay(); });

  // Agent 忙碌态 + 不限长度消息队列（参考 WorkBuddy / TRAE）
  let agentBusy = false;
  const messageQueue = [];
  let queueBadge = null;
  function updateQueueBadge() {
    if (!queueBadge) {
      queueBadge = document.createElement("span");
      queueBadge.className = "send-queue-badge";
      sendBtn?.parentElement?.appendChild(queueBadge);
    }
    if (!queueBadge) return;
    queueBadge.hidden = messageQueue.length === 0;
    queueBadge.textContent = String(messageQueue.length);
    queueBadge.title = `${messageQueue.length} 条消息排队等待发送`;
  }
  function setAgentBusy(busy) {
    agentBusy = Boolean(busy);
    sendBtn?.classList.toggle("is-busy", agentBusy);
    if (sendBtn) {
      sendBtn.textContent = agentBusy ? "■ 停止" : "发送";
      sendBtn.title = agentBusy ? "停止当前任务 · 可继续输入并排队" : "发送消息 (Enter)";
    }
    if (!agentBusy) flushMessageQueue();
  }
  function flushMessageQueue() {
    if (agentBusy || !messageQueue.length) return;
    const next = messageQueue.shift();
    updateQueueBadge();
    send({ text: next });
  }
  function clearMessageQueue() {
    messageQueue.length = 0;
    updateQueueBadge();
  }

  async function send({ channel = null, label = null, text = null } = {}) {
    const prepareStartedAt = performance.now();
    if (inputLocked) return;
    const fromInput = (text == null);
    // 忙碌期间允许继续输入：Enter/发送把文本排队，空闲后自动逐条发送；附件留在输入区一起发
    if (fromInput && agentBusy) {
      const queued = msgInput.value.trim();
      if (!queued) return;
      messageQueue.push(queued);
      msgInput.value = "";
      autoGrowInput();
      updateQueueBadge();
      showFileToast(`已加入队列（${messageQueue.length} 条），当前任务完成后自动发送`);
      return;
    }
    const rawContent = (fromInput ? msgInput.value : text).trim();
    const pastedAttachments = fromInput ? snapshotPastedImages() : [];
    const stagedFiles = fromInput ? [...pendingFileAttachments] : [];
    if (!rawContent && pastedAttachments.length === 0 && stagedFiles.length === 0) return;
    const pendingKey = localSendKey(channel, rawContent, pastedAttachments, stagedFiles);
    if (pendingLocalSends.has(pendingKey)) return;
    pendingLocalSends.add(pendingKey);
    if (fromInput) {
      msgInput.value = "";
      clearPastedImages();
      autoGrowInput();
    }
    const prepared = { content: rawContent, displayContent: rawContent, attachments: [] };
    prepared.attachments = [...(prepared.attachments || []), ...pastedAttachments];
    prepared.displayContent = appendAttachmentMarkdown(prepared.displayContent || prepared.content, pastedAttachments);
    // 纯文件（无文本）时给后端一个可读占位内容，确保和输入文本一样触发同一轮 Agent 处理
    const fallbackText = stagedFiles.length
      ? `已上传 ${stagedFiles.length} 个文件（${stagedFiles.map(item => item.name).join("、")}），请查看并处理。`
      : "";
    const content = prepared.content || fallbackText;
    if (!content && !prepared.attachments.length) {
      pendingLocalSends.delete(pendingKey);
      return;
    }
    // If onUserMessage returns a string, use it as the backend payload; if it returns false, skip the backend call
    const override = onUserMessage?.(content);
    if (override === false) {
      pendingLocalSends.delete(pendingKey);
      return;
    }
    const clientMessageId = newClientMessageId();
    const previewResources = stagedFiles.map(item => ({
      name: item.name,
      mime: item.mime,
      size: item.size,
      preview_url: item.preview_url,
    }));
    const messageElement = addMsg("user", prepared.displayContent || content, {
      label: label || (stagedFiles.length ? t("shell.resourceLabel") : undefined),
      channel: stagedFiles.length ? "RESOURCE" : "",
      resources: previewResources,
      resourceState: stagedFiles.length ? "uploading" : "",
      resourceText: prepared.displayContent || content,
      clientMessageId,
      dedupe: false,
      forceScroll: true,
    });
    openChat();
    scheduleClose(1000);

    try {
      if (stagedFiles.length) {
        const uploadBody = await uploadStagedResourceFiles(
          stagedFiles.map(item => item.file || item),
          clientMessageId,
        );
        reconcileResourceMessage(
          uploadBody.client_message_id || clientMessageId,
          uploadBody.conversation_id || uploadBody.conversationId,
          uploadBody.resources || previewResources,
          uploadBody.resource_state || "pending",
        );
      }
      const backendText = (typeof override === "string") ? override : content;
      const payload = {
        content: backendText,
        from_id: "ID:000001",
        client_id: getUiClientId(),
        client_message_id: clientMessageId,
      };
      if (prepared.attachments.length && backendText === content) payload.attachments = prepared.attachments;
      if (channel) payload.channel = channel;
      if (String(channel || "").toUpperCase() === "VOICE" || channel === "语音识别") {
        window.ellaVoiceDiag?.("voice-message-post", {
          client_id: payload.client_id,
          client_message_id: clientMessageId,
          channel,
          text_length: backendText.length,
        });
      }
      const resp = await postTimedMessage(`${apiBase}/message`, payload, prepareStartedAt);
      if (!resp.ok) {
        let message = `HTTP ${resp.status}`;
        try {
          const body = await resp.json();
          message = body.error || body.message || message;
        } catch {}
        throw new Error(message);
      }
      const responseBody = await resp.json();
      if (String(channel || "").toUpperCase() === "VOICE" || channel === "语音识别") {
        window.ellaVoiceDiag?.("voice-message-accepted", {
          client_id: responseBody.client_id || payload.client_id,
          client_message_id: responseBody.client_message_id || clientMessageId,
          conversation_id: responseBody.conversation_id || 0,
        });
      }
      reconcileSentMessage(clientMessageId, responseBody.conversation_id || responseBody.conversationId);
    } catch (error) {
      clientRequestPerformance.failed({ client_message_id: clientMessageId });
      console.warn("[send]", error.message);
      if (stagedFiles.length) {
        for (const item of stagedFiles) pendingFileAttachments.push(item);
        renderPastedImages();
        updateResourceMessageElement(messageElement, {
          state: "failed",
          detail: error?.message || t("shell.resourceFailed"),
        });
      } else {
        const errText = String(error?.message || "未知错误");
        const hint = /(429|rate limit|too many requests|quota|insufficient|额度|余额|欠费)/i.test(errText)
          ? `⚠ 额度不足或请求受限：${errText}`
          : /(network|fetch|timeout|ECONN|连接)/i.test(errText)
            ? `⚠ 网络异常：${errText}`
            : `${t("shell.sendFailed")}：${errText}`;
        addMsg("jarvis", hint);
      }
      openChat(true);
    } finally {
      pendingLocalSends.delete(pendingKey);
    }
  }

  chatArea.addEventListener("mouseenter", () => {
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = null; }
    openChat();
  });
  chatArea.addEventListener("mouseleave", () => scheduleClose());
  chatPinButton?.addEventListener("click", () => setChatPinned(!chatPinned));
  msgInput.addEventListener("focus", () => {
    openChat();
    if (!inputLocked) msgInput.placeholder = defaultInputPlaceholder();
  });
  msgInput.addEventListener("blur", () => {
    compositionActive = false;
    if (!inputLocked) msgInput.placeholder = idlePlaceholder();
    if (!isTyping()) scheduleClose();
    // 延迟关闭，让命令项的 mousedown 先触发
    setTimeout(hideSlashMenu, 120);
  });
  msgInput.addEventListener("input", () => {
    autoGrowInput();
    updateSlashMenu();
    if (isTyping()) openChat();
    else if (!hasPendingJarvisMessage || pendingMessageDismissed) scheduleClose();
  });
  msgInput.addEventListener("paste", (event) => {
    const allFiles = collectClipboardFiles(event);
    if (!allFiles.length) return;
    const imageFiles = allFiles.filter(file => String(file.type || "").startsWith("image/"));
    const otherFiles = allFiles.filter(file => !String(file.type || "").startsWith("image/"));
    if (imageFiles.length) {
      addPastedImageFiles(imageFiles);
      openChat();
    }
    // 非图片文件（PDF/Word/代码/压缩包等）作为资源卡片加入对话，AI 可查看/编辑/回传。
    if (otherFiles.length) {
      event.preventDefault();
      void stageDroppedResourceFiles(otherFiles);
    }
  });

  // 附件按钮：打开文件选择器，复用拖拽资源的落盘链路（/message/resources）。
  if (attachBtn && attachInput) {
    attachBtn.addEventListener("click", () => {
      try { attachInput.click(); } catch {}
    });
    attachInput.addEventListener("change", () => {
      const files = Array.from(attachInput.files || []);
      attachInput.value = "";
      if (files.length) void stageDroppedResourceFiles(files);
    });
  }
  msgInput.addEventListener("compositionstart", () => {
    compositionActive = true;
  });
  msgInput.addEventListener("compositionend", () => {
    compositionActive = false;
  });
  msgInput.addEventListener("keydown", event => {
    // 输入法中的 Enter/方向键用于确认或选择候选，不能触发发送或斜杠菜单。
    if (isImeComposing(event, compositionActive)) return;
    if (handleSlashKeydown(event)) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  });
  sendBtn.addEventListener("click", () => {
    if (agentBusy) {
      window.dispatchEvent(new CustomEvent("ella:stop-agent"));
      return;
    }
    send();
  });
  window.addEventListener("ella:space-ptt-change", () => {
    if (!inputLocked) msgInput.placeholder = idlePlaceholder();
  });

  // 初始未聚焦：显示语音输入提示
  if (!inputLocked) msgInput.placeholder = idlePlaceholder();

  // ── 斜杠命令 ────────────────────────────────────────────────
  // 输入框以 "/" 开头时弹出命令菜单。ASR/TTS/LLM 直接打开对应设置面板；
  // 视频生成无独立面板，预填一句配置请求由 Agent 引导。
  const slashMenu = document.getElementById("slash-menu");
  const SLASH_COMMANDS = [
    {
      cmd: "/llm", keys: ["llm", "模型", "model"],
      label: t("slash.llmLabel"), desc: t("slash.llmDescription"),
      run: () => openSettings?.("llm"),
    },
    {
      cmd: "/voice", keys: ["voice", "asr", "语音对话", "语音识别", "shibie"],
      label: t("slash.voiceLabel"), desc: t("slash.voiceDescription"),
      run: () => openSettings?.("voice"),
    },
    {
      cmd: "/tts", keys: ["tts", "语音合成", "hecheng"],
      label: t("slash.ttsLabel"), desc: t("slash.ttsDescription"),
      run: openVoiceTTS,
    },
    {
      cmd: "/video", keys: ["video", "视频", "视频生成", "seedance", "huoshan"],
      label: t("slash.videoLabel"), desc: t("slash.videoDescription"),
      run: prefillVideoConfig,
    },
    {
      cmd: "/help", keys: ["help", "帮助", "命令"],
      label: t("slash.helpLabel"), desc: t("slash.helpDescription"),
      run: showSlashHelp,
    },
  ];

  let slashItems = [];    // 当前过滤后的命令
  let slashActive = -1;   // 当前高亮索引

  function slashQuery() {
    const v = msgInput.value;
    if (!v.startsWith("/")) return null;
    return v.slice(1).trim().toLowerCase();
  }

  function filterSlash(q) {
    if (!q) return SLASH_COMMANDS.slice();
    return SLASH_COMMANDS.filter(c =>
      c.cmd.slice(1).startsWith(q) ||
      c.keys.some(k => k.toLowerCase().includes(q)) ||
      c.label.includes(q)
    );
  }

  function renderSlashMenu() {
    slashMenu.innerHTML = "";
    if (!slashItems.length) {
      const empty = document.createElement("div");
      empty.className = "slash-empty";
      empty.textContent = t("shell.noMatchingCommand");
      slashMenu.appendChild(empty);
      return;
    }
    slashItems.forEach((c, i) => {
      const item = document.createElement("div");
      item.className = "slash-item" + (i === slashActive ? " active" : "");
      item.setAttribute("role", "option");
      item.innerHTML =
        '<span class="slash-cmd"></span>' +
        '<span class="slash-text"><div class="slash-label"></div><div class="slash-desc"></div></span>';
      item.querySelector(".slash-cmd").textContent = c.cmd;
      item.querySelector(".slash-label").textContent = c.label;
      item.querySelector(".slash-desc").textContent = c.desc;
      // 用 mousedown 而非 click：抢在输入框 blur 之前执行，保留焦点
      item.addEventListener("mousedown", (e) => { e.preventDefault(); runSlash(c); });
      item.addEventListener("mouseenter", () => { slashActive = i; highlightSlash(); });
      slashMenu.appendChild(item);
    });
  }

  function highlightSlash() {
    Array.from(slashMenu.children).forEach((el, i) =>
      el.classList.toggle("active", i === slashActive));
  }

  function updateSlashMenu() {
    const q = slashQuery();
    if (q === null) { hideSlashMenu(); return; }
    slashItems = filterSlash(q);
    slashActive = slashItems.length ? 0 : -1;
    renderSlashMenu();
    slashMenu.hidden = false;
  }

  function hideSlashMenu() {
    slashMenu.hidden = true;
    slashItems = [];
    slashActive = -1;
  }

  function handleSlashKeydown(event) {
    if (slashMenu.hidden) return false;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (slashItems.length) { slashActive = (slashActive + 1) % slashItems.length; highlightSlash(); }
        return true;
      case "ArrowUp":
        event.preventDefault();
        if (slashItems.length) { slashActive = (slashActive - 1 + slashItems.length) % slashItems.length; highlightSlash(); }
        return true;
      case "Tab":
      case "Enter":
        if (slashActive >= 0 && slashItems[slashActive]) {
          event.preventDefault();
          runSlash(slashItems[slashActive]);
          return true;
        }
        return false;
      case "Escape":
        event.preventDefault();
        hideSlashMenu();
        return true;
      default:
        return false;
    }
  }

  function runSlash(c) {
    hideSlashMenu();
    msgInput.value = "";   // 清掉已输入的 "/xxx"
    autoGrowInput();
    try { c.run(); } catch (e) { console.warn("[slash]", c.cmd, e); }
  }

  function openVoiceTTS() {
    openSettings?.("voice");
    setTimeout(() => {
      document.getElementById("settings-tts-section")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  }

  function prefillVideoConfig() {
    // 视频生成（火山方舟 Seedance）没有独立设置面板，靠对话引导配置
    msgInput.value = t("slash.videoPrompt");
    openChat();
    autoGrowInput();
    try { msgInput.focus(); } catch {}
  }

  function showSlashHelp() {
    const lines = SLASH_COMMANDS.map(c => `· \`${c.cmd}\` — ${c.label}：${c.desc}`).join("\n");
    addMsg("jarvis", `${t("slash.helpIntro")}\n\n${lines}`, { alert: false, pending: false });
    openChat();
  }

  document.addEventListener("pointerdown", event => {
    if (chatArea.contains(event.target)) return;
    if (chatPinned) return;
    if (hasPendingJarvisMessage && !isTyping()) {
      pendingMessageDismissed = true;
      closeChat();
      return;
    }
    if (!isTyping()) {
      if (closeTimer) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
      chatHistory.classList.remove("open");
    }
  });

  setChatPinned(readPinnedPreference(), { persist: false });

  function deleteLastUserMsg() {
    const msgs = chatMessages.querySelectorAll('.msg-user')
    if (!msgs.length) return
    const last = msgs[msgs.length - 1]
    last.style.transition = 'opacity 0.3s ease'
    last.style.opacity = '0'
    setTimeout(() => last.remove(), 300)
  }

  // ── 流式回复气泡 ───────────────────────────────────────────────
  // 后端 LLM 边生成边通过 stream_chunk 推 token；这里先建一个空的 jarvis 气泡，
  // 随 token 到达不断重渲染，等权威的 message 事件到达再 finalize 成最终干净全文。
  // 该气泡始终是最后一个 .msg-jarvis，所以打断 ✋（updateLastJarvisMsg）照常作用其上。
  // 流式显示：按厂家 SSE 原速逐块即时渲染，输出到一个字就显示到一个字，不做人为延迟。
  const streamRender = { target: "", body: null };
  function replaceLiveBody(text) {
    if (!liveEl) return null;
    const shouldScrollToBottom = isNearChatBottom();
    const children = Array.from(liveEl.children);
    for (let i = 1; i < children.length; i++) children[i].remove();
    const body = createMarkdownBody(text);
    liveEl.appendChild(body);
    streamRender.body = body;
    scrollChatToBottomIfFollowing(shouldScrollToBottom);
    return body;
  }

  function beginLiveJarvisMsg({ alert = true } = {}) {
    if (liveEl) finalizeLiveJarvisMsg(null);  // 兜底：上一轮孤儿气泡先定稿
    streamRender.target = "";
    const shouldScrollToBottom = isNearChatBottom();
    const div = document.createElement("div");
    div.className = "msg msg-jarvis msg-live";
    const labelSpan = document.createElement("span");
    labelSpan.className = "msg-label";
    labelSpan.textContent = getAgentName();
    div.appendChild(labelSpan);
    div.appendChild(createMarkdownBody(""));
    chatMessages.appendChild(div);
    liveEl = div;
    currentToolGroup = null;
    currentFileCardPaths.clear();
    hasPendingJarvisMessage = true;
    pendingMessageDismissed = false;
    if (alert) playJarvisAlert();
    openChat();
    scrollChatToBottomIfFollowing(shouldScrollToBottom);
  }

  function updateLiveJarvisMsg(text) {
    if (!liveEl) return null;
    streamRender.target = String(text || "");
    return replaceLiveBody(streamRender.target);
  }

  // text 为字符串则替换为权威全文；为 null 仅去掉 live 标记（保留已流出的全部内容）
  function finalizeLiveJarvisMsg(text, options = {}) {
    if (!liveEl) return false;
    const shouldScrollToBottom = isNearChatBottom();
    const finalText = typeof text === "string" ? text : streamRender.target;
    if (finalText) {
      const labelText = getAgentName();
      if (typeof text === "string" && !claimRenderedMessage({ messageId: options.messageId, role: "jarvis", text, label: labelText, source: options.source || "event" })) {
        liveEl.remove();
        liveEl = null;
        streamRender.target = "";
        return false;
      }
      const normalizedId = normalizeMessageId(options.messageId);
      if (normalizedId) liveEl.dataset.messageId = normalizedId;
      const body = replaceLiveBody(finalText);
      if (options.performance && body) clientRequestPerformance.textRendered(options.performance, body);
    }
    streamRender.target = "";
    liveEl.classList.remove("msg-live");
    liveEl = null;
    scrollChatToBottomIfFollowing(shouldScrollToBottom);
    return true;
  }

  function setLastTokenUsage(info = {}) {
    const total = Number(info.totalTokens || 0);
    if (!total || !chatMessages) return;
    const msgs = chatMessages.querySelectorAll(".msg-jarvis");
    const el = msgs[msgs.length - 1];
    if (!el) return;
    let badge = el.querySelector(".msg-token-badge");
    if (!badge) {
      badge = document.createElement("span");
      badge.className = "msg-token-badge";
      el.appendChild(badge);
    }
    const fmt = n => Number(n || 0).toLocaleString();
    badge.textContent = `↑ ${fmt(info.inputTokens)} · ↓ ${fmt(info.outputTokens)} · ${fmt(total)} tokens${info.model ? " · " + info.model : ""}`;
    badge.title = "模型厂商返回的真实 token 用量";
  }

  function hasLiveJarvisMsg() { return !!liveEl; }

  // ── 气泡内工具调用条 ────────────────────────────────────────────
  // 同一轮（下一条聊天消息之前）的工具调用归并进一个默认折叠的组，
  // 点组标题展开/收起全部行；每行可单独展开参数 + 结果详情。
  // 不参与流式气泡（liveEl），addMsg / beginLiveJarvisMsg 会开启新组。
  function compactArrowArg(value, max = 240) {
    let text = "";
    if (typeof value === "string") text = value;
    else if (value != null) {
      try { text = JSON.stringify(value, null, 2); } catch { text = String(value); }
    }
    text = text.replace(/\s+/g, " ").trim();
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }

  // ── 思考过程区（.msg-thinking）────────────────────────────────────
  // 与正文气泡（liveEl）严格分离：独立的 .msg 块，位于正文气泡之前。
  // 正常 Agent 对话流：思考过程默认展开、流式追加时实时可见，点标题可手动折叠。
  function beginNewTurn() {
    // 定稿上一轮思考后必须解除引用：ensureThinkingCard 会复用仍在 DOM 中的旧卡片，
    // 不置空会把新一轮思考继续追加到上一轮的气泡里。
    finalizeThinking();
    currentThinking = null;
    settlePendingToolCalls();
    currentToolGroup = null;
    currentFileCardPaths.clear();
  }

  function startNewChatRound() {
    beginNewTurn();
  }

  function ensureThinkingCard() {
    if (currentThinking && currentThinking.el.parentElement === chatMessages) return currentThinking;
    const el = document.createElement("div");
    el.className = "msg-thinking expanded";
    const head = document.createElement("div");
    head.className = "msg-thinking-head";
    head.setAttribute("role", "button");
    head.tabIndex = 0;
    head.setAttribute("aria-expanded", "true");
    const chevron = document.createElement("span");
    chevron.className = "msg-thinking-chevron";
    chevron.textContent = "▾";  // 默认展开：思考过程直接可见，点击可折叠
    const title = document.createElement("span");
    title.className = "msg-thinking-title";
    title.setAttribute("data-i18n-ignore", "");
    title.textContent = thinkingLabels().title;
    head.appendChild(chevron);
    head.appendChild(title);
    const body = document.createElement("pre");
    body.className = "msg-thinking-body";
    body.setAttribute("data-i18n-ignore", "");
    el.appendChild(head);
    el.appendChild(body);
    const toggle = () => {
      const expanded = el.classList.toggle("expanded");
      el.classList.toggle("collapsed", !expanded);
      head.setAttribute("aria-expanded", expanded ? "true" : "false");
      chevron.textContent = expanded ? "▾" : "▸";
    };
    head.addEventListener("click", toggle);
    head.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        toggle();
      }
    });
    // 已有正文气泡时插到它前面；否则追加到末尾（正文气泡稍后建在它后面）
    if (liveEl && liveEl.parentElement === chatMessages) chatMessages.insertBefore(el, liveEl);
    else chatMessages.appendChild(el);
    currentThinking = { el, title, body, text: "", primaryText: "", startedAt: Date.now(), endedAt: 0 };
    return currentThinking;
  }

  function thinkingLabels() {
    const zh = isChineseUi();
    return {
      title: zh ? "思考过程" : "Thinking",
      done: zh ? "思考过程（已完成）" : "Thinking (done)",
      elapsed: (n) => (zh ? `思考过程 · 已用 ${n} 秒` : `Thinking (${n}s)`),
    };
  }

  function setThinkingTitle(state) {
    if (!state) return;
    const labels = thinkingLabels();
    const seconds = Math.max(0, Math.round(((state.endedAt || Date.now()) - state.startedAt) / 1000));
    const liveCount = state.endedAt ? "" : (state.text.length ? ` · ${state.text.length}` : "");
    state.title.textContent = state.endedAt
      ? (seconds >= 1 ? labels.elapsed(seconds) : labels.done)
      : labels.title + liveCount;
  }

  function appendThinking(text, options = {}) {
    if (!chatMessages) return null;
    let chunk = text == null ? "" : String(text);
    if (!chunk) return currentThinking?.el || null;
    // 多个并发流（如后台 L2 心跳）的思考不混入主对话的思考区
    if (options && options.primary === false) return null;
    const shouldScrollToBottom = isNearChatBottom();
    const state = ensureThinkingCard();
    // 换到新的模型调用（新一轮思考）时重新计时，文本继续累积
    if (state.endedAt) {
      state.endedAt = 0;
      state.startedAt = Date.now();
    }
    state.text += chunk;
    renderThinkingBody(state);
    setThinkingTitle(state);
    // 思考过程保持展开、内容区跟随最新一行（仅在聊天列表原本贴底时跟随滚动）
    scrollChatToBottomIfFollowing(shouldScrollToBottom);
    return state.el;
  }

  function renderThinkingBody(state) {
    if (!state) return;
    if (state.renderTimer) return;  // 流式追加时按帧合并，避免每个 token 重排
    state.renderTimer = setTimeout(() => {
      state.renderTimer = null;
      if (currentThinking === state && state.el.parentElement === chatMessages) {
        state.body.textContent = state.text.slice(-60000);
        // 展开状态下的思考框自动滚到最新内容
        if (!state.el.classList.contains("collapsed")) {
          state.body.scrollTop = state.body.scrollHeight;
        }
      }
    }, 120);
  }

  function flushThinkingBody(state) {
    if (!state) return;
    if (state.renderTimer) { clearTimeout(state.renderTimer); state.renderTimer = null; }
    state.body.textContent = state.text.slice(-60000);
  }

  function finalizeThinking() {
    const state = currentThinking;
    if (!state) return false;
    if (state.el.parentElement !== chatMessages) { currentThinking = null; return false; }
    if (!state.text.trim()) {
      state.el.remove();
      currentThinking = null;
      return false;
    }
    if (!state.endedAt) state.endedAt = Date.now();
    flushThinkingBody(state);
    setThinkingTitle(state);
    state.el.classList.remove("msg-thinking-live");
    return true;
  }

  // ── 文件 / 产物卡片（.msg-file-card）──────────────────────────────
  const FILE_CARD_IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "ico", "avif"]);
  const FILE_CARD_FILE_TOOLS = new Set(["write_file", "edit_file", "send_file", "open_in_folder", "make_dir", "create_file", "save_file", "export_file"]);
  const FILE_CARD_PATH_KEYS = ["path", "file_path", "filepath", "target", "target_path", "file", "filename", "output_path", "saved_path", "url", "src"];
  const FILE_CARD_SKIP_DIRS = /(?:^|[\\/])(?:node_modules|\.git)(?:[\\/]|$)/i;

  function normalizeToolKey(name) {
    const raw = String(name || "").trim();
    if (raw.startsWith("mcp__")) return raw.split("__").at(-1) || raw;
    return raw;
  }

  function isChineseUi() {
    try { return /^zh/i.test(t("format.warmup", { seconds: 1 }) || ""); } catch { return false; }
  }

  function toolCategoryOf(name) {
    if (/command|shell|bash|cmd|powershell|terminal|exec_|^exec|^kill_process/i.test(String(name || ""))) return "shell";
    return "tool";
  }

  function toolGroupLabel(category, names) {
    if (category === "shell") return "运行命令";
    if (names && names.size === 1) {
      const only = Array.from(names)[0] || "";
      if (only && /_/.test(only)) {
        try { return friendlyToolName(only, {}) || "工具调用"; } catch {}
      }
    }
    return "工具调用";
  }

  function looksLikeLocalPath(value) {
    if (typeof value !== "string") return false;
    const raw = value.trim();
    if (!raw || raw.length > 600 || /[\r\n<>|*?"]/.test(raw)) return false;
    // 先判盘符/UNC，再排除 http(s) 等 URL（Windows 盘符也形如 C:\，但后面没有 //）
    if (/^[a-z]:[\\/]/i.test(raw) && !/^[a-z]:\/\//i.test(raw)) return true;        // C:\... 或 C:/...
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) && !/^file:\/\//i.test(raw)) return false;
    if (/^\\\\[^\\]+\\/.test(raw)) return true;         // UNC 共享路径
    if (/^file:\/\//i.test(raw)) return true;
    if (/^~[\\/]/.test(raw)) return true;
    if (raw.startsWith("/") && !raw.startsWith("//") && raw.split("/").length >= 3) return true; // 至少 /a/b
    if (/^(?:sandbox|workspace|workspaces|output|outputs|temp|tmp|downloads|desktop|docs|documents|media|assets)[\\/][^\s]+/i.test(raw)) return true;
    return false;
  }

  function fileNameOf(filePath) {
    const parts = String(filePath || "").replace(/[\\/]+$/, "").split(/[\\/]/);
    return parts[parts.length - 1] || String(filePath || "");
  }

  function extOf(filePath) {
    const m = String(filePath || "").match(/\.([a-z0-9]{1,10})$/i);
    return (m?.[1] || "").toLowerCase();
  }

  function pathKey(filePath) {
    return String(filePath || "").trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  }

  function compactPathLabel(filePath) {
    const raw = String(filePath || "").trim();
    if (raw.length <= 62) return raw;
    const name = fileNameOf(raw);
    return `…/${name}`;
  }

  function readFileCardOpenHandler() {
    if (fileCardOpenHandler) return fileCardOpenHandler;
    if (typeof window !== "undefined" && window.__ellaFileCardOpen) return window.__ellaFileCardOpen;
    return null;
  }

  function showFileToast(message) {
    if (!message) return;
    try { fileCardToastHandler?.(message); } catch {}
  }

  async function copyTextToClipboard(text) {
    try {
      if (navigator?.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch {}
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch { return false; }
  }

  async function openFileCardPath(filePath) {
    const path = String(filePath || "").trim();
    if (!path) return false;
    const handler = readFileCardOpenHandler();
    let result = null;
    try { result = handler ? await handler(path) : null; } catch (e) { result = { ok: false, error: e?.message || String(e) }; }
    if (result && result.ok === true) return true;
    if (!result) {
      showFileToast("文件卡片打开不可用：请确认已通过 Electron 或本地服务运行");
      return false;
    }
    showFileToast(result.error ? `打开失败：${result.error}` : "打开失败");
    return false;
  }

  function addFileCard({ path: filePath, size = null, mime = "", previewUrl = "", source = "" } = {}) {
    if (!chatMessages) return null;
    const raw = String(filePath || "").trim();
    if (!raw) return null;
    const shouldScrollToBottom = isNearChatBottom();
    const ext = extOf(raw);
    const name = fileNameOf(raw);
    const isImage = FILE_CARD_IMAGE_EXTS.has(ext);

    const card = document.createElement("div");
    card.className = "msg-file-card";
    card.dataset.path = raw;
    if (ext) card.dataset.ext = ext;
    if (source) card.dataset.source = source;
    card.setAttribute("data-i18n-ignore", "");

    const bar = document.createElement("div");
    bar.className = "msg-file-card-bar";
    const barName = document.createElement("span");
    barName.className = "msg-file-card-bar-name";
    barName.textContent = name;
    barName.title = raw;
    bar.appendChild(barName);
    const actions = document.createElement("span");
    actions.className = "msg-file-card-actions";
    const makeAction = (label, title, handler) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "msg-file-card-action";
      btn.setAttribute("data-i18n-ignore", "");
      btn.setAttribute("aria-label", title);
      btn.title = title;
      btn.textContent = label;
      btn.addEventListener("click", (event) => { event.stopPropagation(); handler(); });
      actions.appendChild(btn);
      return btn;
    };
    const zh = isChineseUi();
    makeAction(zh ? "复制" : "Copy", zh ? "复制路径" : "Copy path", () => { copyTextToClipboard(raw).then(ok => showFileToast(ok ? (zh ? "已复制路径" : "Path copied") : (zh ? "复制失败" : "Copy failed"))); });
    makeAction(zh ? "打开" : "Open", zh ? "打开本地文件" : "Open local file", () => { openFileCardPath(raw); });
    let preview = null;
    makeAction(zh ? "全屏" : "Full", zh ? "预览" : "Preview", () => {
      if (!preview) { openFileCardPath(raw); return; }
      const on = card.classList.toggle("previewing");
      preview.hidden = !on;
      try {
        if (!on) { if (document.fullscreenElement) document.exitFullscreen?.(); }
        else if (preview.requestFullscreen) preview.requestFullscreen().catch(() => {});
      } catch {}
    });
    bar.appendChild(actions);

    const body = document.createElement("div");
    body.className = "msg-file-card-body";
    body.setAttribute("role", "button");
    body.tabIndex = 0;
    if (isImage && (!source || /^[\\/]?media[\\/]|^sandbox[\\/]|^file:/i.test(raw) || previewUrl)) {
      preview = document.createElement("img");
      preview.className = "msg-file-card-thumb";
      preview.alt = name;
      preview.draggable = false;
      if (previewUrl || (!/^[a-z]:[\\/]/i.test(raw) && !/^\\/.test(raw) && !/^[/\\]/.test(raw))) {
        preview.src = previewUrl || `${apiBase}/media/local-file?path=${encodeURIComponent(raw)}`;
        preview.addEventListener("error", () => { preview.classList.add("broken"); preview.removeAttribute("src"); });
      } else {
        // 绝对路径没有可靠的缩略图地址时退回类型图标，点击仍可打开本地文件
        const icon = document.createElement("span");
        icon.className = "msg-file-card-icon";
        icon.textContent = (ext || "IMG").toUpperCase().slice(0, 5);
        body.appendChild(icon);
        preview = null;
      }
      body.appendChild(preview);
    } else {
      const icon = document.createElement("span");
      icon.className = "msg-file-card-icon";
      icon.textContent = (ext || "FILE").toUpperCase().slice(0, 5);
      body.appendChild(icon);
    }
    const copyWrap = document.createElement("span");
    copyWrap.className = "msg-file-card-copy";
    const titleEl = document.createElement("span");
    titleEl.className = "msg-file-card-name";
    titleEl.textContent = name;
    const meta = document.createElement("span");
    meta.className = "msg-file-card-meta";
    const sizeText = Number.isFinite(Number(size)) && size !== null && size !== "" && Number(size) > 0
      ? formatResourceBytes(Number(size)) : "";
    const kindText = `${(ext || "file").toUpperCase()} 文件`;
    meta.textContent = [kindText, sizeText, mime ? String(mime).replace(/^application\//, "") : ""].filter(Boolean).join(" · ");
    const pathEl = document.createElement("span");
    pathEl.className = "msg-file-card-path";
    pathEl.textContent = compactPathLabel(raw);
    pathEl.title = raw;
    copyWrap.append(titleEl, meta, pathEl);
    body.appendChild(copyWrap);
    const openHint = document.createElement("span");
    openHint.className = "msg-file-card-open-hint";
    openHint.setAttribute("data-i18n-ignore", "");
    openHint.textContent = zh ? "打开 →" : "Open →";
    body.appendChild(openHint);

    const openEverything = () => { openFileCardPath(raw); };
    body.addEventListener("click", openEverything);
    body.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openEverything(); }
    });

    card.appendChild(bar);
    card.appendChild(body);
    chatMessages.appendChild(card);
    scrollChatToBottomIfFollowing(shouldScrollToBottom);
    return card;
  }

  function collectFilePathsFromValue(value, out, depth = 0) {
    if (depth > 3 || out.length >= 6 || value == null) return;
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (looksLikeLocalPath(trimmed)) { out.push(trimmed); return; }
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try { collectFilePathsFromValue(JSON.parse(trimmed), out, depth + 1); } catch {}
      }
      return;
    }
    if (typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 12)) collectFilePathsFromValue(item, out, depth + 1);
      return;
    }
    // 优先常见路径键；防止把命令内容、消息文本误当路径
    for (const key of FILE_CARD_PATH_KEYS) {
      if (!(key in value)) continue;
      const v = value[key];
      if (typeof v === "string" && looksLikeLocalPath(v)) out.push(v.trim());
    }
  }

  function maybeAddFileCardsFromTool(name, args, resultStr, failure) {
    if (failure && !resultStr.trim()) return;
    const key = normalizeToolKey(name);
    let parsed = null;
    try { parsed = resultStr.trim().startsWith("{") ? JSON.parse(resultStr) : null; } catch {}
    const paths = [];
    const resultOk = !parsed || parsed.ok !== false;
    if (!FILE_CARD_FILE_TOOLS.has(key) && !(parsed && (parsed.path || parsed.file_path || parsed.url))) return;
    // 结果里明确 ok:false 的调用不生成卡片（如写入失败），除非是 send_file 已有 url
    if (!resultOk) return;
    if (key === "open_in_folder") {
      // 打开文件夹工具只展示明确的文件路径
      if (parsed && typeof parsed.path === "string" && looksLikeLocalPath(parsed.path)) paths.push(parsed.path);
      else if (args && typeof args.path === "string" && looksLikeLocalPath(args.path) && /\.\w{1,10}$/.test(args.path.trim())) paths.push(args.path);
    } else {
      collectFilePathsFromValue(parsed, paths);
      collectFilePathsFromValue(args, paths);
    }
    const seen = new Set();
    for (const p of paths) {
      if (FILE_CARD_SKIP_DIRS.test(p)) continue;
      const k = pathKey(p);
      if (!k || seen.has(k) || currentFileCardPaths.has(k)) continue;
      seen.add(k);
      currentFileCardPaths.add(k);
      const size = parsed && typeof parsed === "object" && Number.isFinite(Number(parsed.size)) ? Number(parsed.size) : null;
      const mime = parsed && typeof parsed === "object" && typeof parsed.mime === "string" ? parsed.mime : "";
      const previewUrl = parsed && typeof parsed === "object" && parsed.url && String(parsed.url).startsWith("/media/") ? String(parsed.url) : "";
      addFileCard({ path: p, size, mime, previewUrl, source: key });
      break;  // 每次工具调用最多生成一张卡片（write_file 等单文件工具只关心主路径）
    }
  }

  function addFileCardsFromText(text) {
    chatMessages.querySelectorAll(".msg-file-card[data-source='message']").forEach(node => node.remove());
    const str = String(text || "").replace(/^_→[^\n]*_\s*\n?/, "");
    if (!str) return 0;
    let count = 0;
    const seen = new Set();
    // 1) sandbox:/xxx 或 file:///xxx 链接
    const urlRe = /\b(?:sandbox:|file:\/\/\/?)([^\s)\]}>"'`]+)/gi;
    let m;
    while ((m = urlRe.exec(str)) && count < 4) {
      let p = m[0];
      if (/^sandbox:/i.test(p)) p = p.slice(8);
      try { p = decodeURIComponent(p); } catch {}
      const ext = extOf(p);
      if (!ext) continue;
      const k = pathKey(p);
      if (currentFileCardPaths.has(k) || seen.has(k)) continue;
      seen.add(k); currentFileCardPaths.add(k);
      addFileCard({ path: p, source: "message" });
      count += 1;
    }
    // 2) 正文中出现的绝对本地路径（至少带扩展名）
    const pathRe = /(?:[A-Za-z]:[\\/]|\\\\[^\\\s]+\\|\/)(?:[^\s"'<>|，。；：、）)]+[\\/])*[^\s"'<>|，。；：、）)]+\.[A-Za-z0-9]{1,8}/g;
    while ((m = pathRe.exec(str)) && count < 4) {
      let p = m[0].replace(/[.,;:!?]+$/, "");
      if (!looksLikeLocalPath(p) || FILE_CARD_SKIP_DIRS.test(p)) continue;
      // URL 链接（http/https/协议相对）不是本地文件；排除 /api/xxx、/media/xxx 这类接口路径
      if (/^\/\//.test(p) || (/^[a-z][a-z0-9+.-]*:\/\//i.test(p) && !/^file:\/\//i.test(p))) continue;
      if (/^\/(?:api|media|vendor|src|assets|static|public)\//i.test(p)) continue;
      const k = pathKey(p);
      if (currentFileCardPaths.has(k) || seen.has(k)) continue;
      seen.add(k); currentFileCardPaths.add(k);
      addFileCard({ path: p, source: "message" });
      count += 1;
    }
    return count;
  }

  function setFileCardHandlers(handlers = {}) {
    if (typeof handlers.openFile === "function") fileCardOpenHandler = handlers.openFile;
    if (typeof handlers.toast === "function") fileCardToastHandler = handlers.toast;
  }

  function ensureToolGroup(category, name, args, normalizedName) {
    if (!currentToolGroup || currentToolGroup.group.parentElement !== chatMessages
      || currentToolGroup.category !== category) {
      // 工具调用之间出现的思考内容归到当前轮的主思考区
      if (currentThinking && currentThinking.el.parentElement === chatMessages) finalizeThinking();
      const group = document.createElement("div");
      // 正常 Agent 对话流：工具步骤默认展开可见（名称/参数/状态一目了然），点标题可折叠
      group.className = "msg-tool-group expanded";
      group.dataset.category = category;
      const head = document.createElement("div");
      head.className = "msg-tool-group-head";
      head.setAttribute("role", "button");
      head.tabIndex = 0;
      head.setAttribute("aria-expanded", "true");
      const chevron = document.createElement("span");
      chevron.className = "msg-tool-chevron";
      chevron.textContent = "▾";
      const title = document.createElement("span");
      title.className = "msg-tool-group-title";
      title.setAttribute("data-i18n-ignore", "");
      const list = document.createElement("div");
      list.className = "msg-tool-group-list";
      head.appendChild(chevron);
      head.appendChild(title);
      group.appendChild(head);
      group.appendChild(list);
      const toggleGroup = () => {
        const expanded = group.classList.toggle("expanded");
        group.classList.toggle("collapsed", !expanded);
        head.setAttribute("aria-expanded", expanded ? "true" : "false");
        chevron.textContent = expanded ? "▾" : "▸";
      };
      head.addEventListener("click", toggleGroup);
      head.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          toggleGroup();
        }
      });
      // 先挂到消息列表末尾，后续同轮工具行再归并进来（下一条聊天消息之前）
      chatMessages.appendChild(group);
      currentToolGroup = {
        group, title, count: 0, failed: 0, category, names: new Set(),
        firstName: name, firstArgs: args,
      };
    }
    return currentToolGroup;
  }

  function refreshToolGroupHeading(state) {
    let groupLabel = state.category === "shell"
      ? (isChineseUi() ? "运行命令" : "Run commands")
      : (isChineseUi() ? "工具调用" : "Tool calls");
    if (state.category !== "shell" && state.count === 1) {
      try {
        let zh = state.names.size === 1 ? friendlyToolName(state.firstName, state.firstArgs) : "";
        if (zh && zh.includes(".")) zh = translateUiText(zh);
        if (zh && zh !== t("tool.generic")) groupLabel = zh;
      } catch {}
    }
    state.title.textContent = state.category !== "shell" && state.names.size === 1 && state.count === 1
      ? groupLabel
      : `${groupLabel} · ${state.count}${state.failed ? ` · ${state.failed} 个失败` : ""}`;
  }

  function registerToolCall(state, name, args, normalizedName, failure) {
    state.count += 1;
    state.names.add(normalizedName || name);
    if (failure) state.failed += 1;
    refreshToolGroupHeading(state);
  }

  function createToolRow(name, args, resultStr, failure, pending = false) {
    const normalizedName = normalizeToolKey(name);
    const row = document.createElement("div");
    row.className = pending ? "msg-tool running" : "msg-tool";
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "msg-tool-head";
    openBtn.setAttribute("aria-expanded", "false");

    const iconSpan = document.createElement("span");
    iconSpan.className = "msg-tool-icon";
    iconSpan.setAttribute("data-i18n-ignore", "");
    iconSpan.textContent = "</>";
    const nameSpan = document.createElement("span");
    nameSpan.className = "msg-tool-name";
    let zhName = normalizedName || name;
    if (isChineseUi()) {
      try {
        const translated = friendlyToolName(name, args);
        if (translated && translated !== t("tool.generic")) zhName = translated;
      } catch {}
    }
    nameSpan.textContent = zhName || normalizedName || name;
    nameSpan.title = `${friendlyToolName(name, args)}${name ? ` (${name})` : ""}`;
    const argsText = compactArrowArg(args, 120);
    const statusSpan = document.createElement("span");
    statusSpan.className = pending
      ? "msg-tool-status running"
      : `msg-tool-status ${failure ? "failed" : "success"}`;
    statusSpan.textContent = pending ? "…" : (failure ? "✗" : "✓");
    const chevron = document.createElement("span");
    chevron.className = "msg-tool-chevron";
    chevron.textContent = "▸";

    openBtn.appendChild(iconSpan);
    openBtn.appendChild(nameSpan);
    if (argsText) {
      const argsSpan = document.createElement("span");
      argsSpan.className = "msg-tool-args";
      argsSpan.textContent = argsText;
      argsSpan.title = argsText;
      openBtn.appendChild(argsSpan);
    }
    openBtn.appendChild(statusSpan);
    openBtn.appendChild(chevron);

    const detail = document.createElement("div");
    detail.className = "msg-tool-detail collapsed";
    if (pending) {
      openBtn.classList.add("no-detail");
      chevron.remove();
    } else {
      const addLine = (label, text) => {
        const line = document.createElement("div");
        line.className = "msg-tool-detail-line";
        const labelEl = document.createElement("span");
        labelEl.className = "msg-tool-detail-label";
        labelEl.setAttribute("data-i18n-ignore", "");
        labelEl.textContent = label;
        const body = document.createElement("pre");
        body.className = "msg-tool-detail-text";
        body.textContent = text;
        line.appendChild(labelEl);
        line.appendChild(body);
        detail.appendChild(line);
      };
      if (argsText) addLine("参数", argsText);
      let detailText = "";
      try { detailText = formatToolDetail(name, args, resultStr); } catch {}
      if (!detailText && resultStr.trim()) detailText = compactArrowArg(resultStr, 600);
      if (failure && !resultStr.trim()) detailText = "（无返回内容）";
      if (detailText) addLine("结果", detailText);
      const hasDetail = detail.childElementCount > 0;
      if (hasDetail) {
        openBtn.addEventListener("click", () => {
          const open = row.classList.toggle("expanded");
          openBtn.setAttribute("aria-expanded", open ? "true" : "false");
          detail.classList.toggle("collapsed", !open);
          chevron.textContent = open ? "▾" : "▸";
        });
      } else {
        openBtn.classList.add("no-detail");
        chevron.remove();
      }
    }

    row.appendChild(openBtn);
    row.appendChild(detail);
    return row;
  }

  // tool_executing 时立即建占位行：长命令/耗时工具一开始就可见，不必等 tool_call 才出现。
  function beginToolCall(data = {}) {
    if (!chatMessages) return null;
    const name = data?.name || "";
    if (!name) return null;
    const args = data?.args || {};
    const normalizedName = normalizeToolKey(name);
    const category = toolCategoryOf(normalizedName);
    const shouldScrollToBottom = isNearChatBottom();
    const state = ensureToolGroup(category, name, args, normalizedName);
    registerToolCall(state, name, args, normalizedName, false);
    const row = createToolRow(name, args, "", false, true);
    state.group.querySelector(".msg-tool-group-list").appendChild(row);
    pendingToolCalls.push({ name, normalizedName, args, row, state });
    scrollChatToBottomIfFollowing(shouldScrollToBottom);
    return state.group;
  }

  function takePendingToolCall(name) {
    const normalizedName = normalizeToolKey(name);
    let index = pendingToolCalls.findIndex(item => item.name === name);
    if (index < 0) index = pendingToolCalls.findIndex(item => item.normalizedName === normalizedName);
    return index < 0 ? null : pendingToolCalls.splice(index, 1)[0];
  }

  // 本轮结束/被抢占/出错时，把没有等到结果的占位行收成中性状态，避免一直转圈。
  function settlePendingToolCalls() {
    let settled = 0;
    for (const item of pendingToolCalls.splice(0)) {
      const row = item?.row;
      if (!row) continue;
      row.classList.remove("running");
      const status = row.querySelector(".msg-tool-status");
      if (status) {
        status.className = "msg-tool-status";
        status.textContent = "·";
      }
      settled += 1;
    }
    return settled;
  }

  function addToolCall(data = {}) {
    if (!chatMessages) return null;
    const name = data?.name || "";
    const args = data?.args || {};
    const resultStr = data?.result == null ? "" : String(data.result);
    const failure = data?.ok === false
      || (data?.ok !== true && /^(错误|失败|异常)[：:]|^(Error|ERROR)\b/.test(resultStr.trim()));

    const normalizedName = normalizeToolKey(name);
    const category = toolCategoryOf(normalizedName);
    const shouldScrollToBottom = isNearChatBottom();
    const pending = takePendingToolCall(name);
    let state;
    if (pending) {
      // 命中 tool_executing 建好的占位行：原地替换为带结果的可展开行，不重复计数。
      state = pending.state;
      if (failure) {
        state.failed += 1;
        refreshToolGroupHeading(state);
      }
      const row = createToolRow(name, args, resultStr, failure);
      if (pending.row.parentElement) pending.row.replaceWith(row);
      else state.group.querySelector(".msg-tool-group-list").appendChild(row);
    } else {
      state = ensureToolGroup(category, name, args, normalizedName);
      registerToolCall(state, name, args, normalizedName, failure);
      const row = createToolRow(name, args, resultStr, failure);
      state.group.querySelector(".msg-tool-group-list").appendChild(row);
    }
    scrollChatToBottomIfFollowing(shouldScrollToBottom);
    try { maybeAddFileCardsFromTool(name, args, resultStr, failure); } catch (e) { console.warn("[chat] file card", e); }
    return state.group;
  }

  // 定稿/更新最后一条正文气泡时，顺带从正文里提取本地文件路径生成文件卡片（不进流式路径）
  function appendFileCardsFromText(text, options = {}) {
    if (options && options.primary === false) return 0;
    try { return addFileCardsFromText(text); } catch (e) { console.warn("[chat] file card text", e); return 0; }
  }

  function updateLastJarvisMsg(newText) {
    const msgs = chatMessages.querySelectorAll('.msg-jarvis');
    if (!msgs.length) return;
    const shouldScrollToBottom = isNearChatBottom();
    const last = msgs[msgs.length - 1];
    // Remove the original markdown body (all child nodes after the label span)
    const children = Array.from(last.children);
    for (let i = 1; i < children.length; i++) children[i].remove();
    last.appendChild(createMarkdownBody(newText));
    scrollChatToBottomIfFollowing(shouldScrollToBottom);
  }

  return {
    addMsg,
    addToolCall,
    beginToolCall,
    settlePendingToolCalls,
    beginNewTurn,
    appendThinking,
    finalizeThinking,
    appendFileCardsFromText,
    setFileCardHandlers,
    deleteLastUserMsg,
    updateLastJarvisMsg,
    beginLiveJarvisMsg,
    updateLiveJarvisMsg,
    finalizeLiveJarvisMsg,
    setLastTokenUsage,
    hasLiveJarvisMsg,
    setAgentBusy,
    clearMessageQueue,
    getQueueLength: () => messageQueue.length,
    applyActivationWarmupLock,
    isComposerLocked: () => inputLocked,
    isTyping,
    openChat,
    restoreChatHistory,
    resetForContextSwitch,
    reconcileSentMessage,
    reconcileResourceMessage,
    markResourceMessagesConsumed,
    send,
    unlockAudioOnFirstGesture,
  };
}
