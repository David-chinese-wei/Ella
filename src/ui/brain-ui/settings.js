import { API } from "./api-client.js";
import {
  applyOutputSink,
  getOutputPreference,
  listOutputDevices,
  setOutputPreference,
} from "./audio-output.js";
import { getLocale, setLocale, t } from "./i18n/index.js";
import {
  getMusicBgMode, setMusicBgMode,
  getMusicWallpaper, setMusicWallpaper,
  getMusicColorEnabled, setMusicColorEnabled,
} from "./music-color.js";

export function initSettings({
  defaultAgentName,
  getAgentName,
  setAgentName,
  getTtsStreamingEnabled,
  setTtsStreamingEnabled,
  getTtsVoiceId,
  setTtsVoiceId,
  setOpenSettings,
} = {}) {
const themeSwitcher = document.getElementById("theme-switcher");
const uiLanguageSelect = document.getElementById("settings-ui-language");
const MEMORY_GRAPH_STORAGE_KEY = "ella-memory-graph-enabled";
const VOICE_SPACE_PTT_KEY = "ella-voice-space-ptt-enabled";
const IGNORED_VERSION_KEY = "ella_ignored_update_version";
const SUPPRESS_UPDATES_KEY = "ella_suppress_update_notifications";
if (uiLanguageSelect) {
  uiLanguageSelect.value = getLocale();
  uiLanguageSelect.addEventListener("change", async () => {
    if (uiLanguageSelect.value === getLocale()) return;
    setLocale(uiLanguageSelect.value);
    try {
      await globalThis.ella?.setUiLanguage?.(uiLanguageSelect.value);
    } catch (error) {
      console.warn("[settings] failed to sync the native UI language:", error?.message || error);
    }
    globalThis.location?.reload?.();
  });
}
// ── TTS settings panel init ───────────────────────────────────────────────────
function updateSecretVisibility(input, toggle, visible, label = "API Key") {
  const isVisible = Boolean(visible);
  if (input) input.type = isVisible ? "text" : "password";
  if (toggle) {
    const action = isVisible ? "隐藏" : "显示";
    toggle.dataset.visible = String(isVisible);
    toggle.setAttribute("aria-label", `${action} ${label}`);
    toggle.title = `${action} ${label}`;
  }
}

function initTTSSettings({ createAutosave, feedback } = {}) {
  const providerSel = document.getElementById("tts-provider-select");
  const voiceSel    = document.getElementById("tts-voice-select");
  const testBtn     = document.getElementById("tts-test-btn");
  const testStatus  = document.getElementById("tts-test-status");
  const doubaoKeyInput = document.getElementById("tts-doubao-key");
  const doubaoKeyToggle = document.getElementById("tts-doubao-key-toggle");
  if (!providerSel) return;

  let doubaoKeyVisible = false;
  function setDoubaoKeyVisible(visible) {
    doubaoKeyVisible = Boolean(visible);
    updateSecretVisibility(doubaoKeyInput, doubaoKeyToggle, doubaoKeyVisible);
  }
  doubaoKeyToggle?.addEventListener("click", () => setDoubaoKeyVisible(!doubaoKeyVisible));

  // 流式合成开关（默认开）：纯播放行为，存在 localStorage
  const streamingToggle = document.getElementById("tts-streaming-toggle");
  if (streamingToggle) {
    streamingToggle.checked = getTtsStreamingEnabled();
    streamingToggle.addEventListener("change", () => {
      setTtsStreamingEnabled(streamingToggle.checked);
      ttsAutosave?.schedule({ immediate: true });
    });
  }

  let allVoices = {};
  let ttsAutosave = null;

  const credSections = {
    doubao:     document.getElementById("tts-creds-doubao"),
    minimax:    document.getElementById("tts-creds-minimax"),
    openai:     document.getElementById("tts-creds-openai"),
    elevenlabs: document.getElementById("tts-creds-elevenlabs"),
    volcano:    document.getElementById("tts-creds-volcano"),
  };
  // 手机端遗留三家共用的「扩展平台配置区」
  const EXTRA_IDS = ["listenhub", "voicehue", "fishaudio"];
  const extraBox = document.getElementById("tts-extra-config");
  const extraEndpoint = document.getElementById("tts-extra-endpoint");
  const extraVoice = document.getElementById("tts-extra-voice");
  const extraKey = document.getElementById("tts-extra-key");
  const extraModelRow = document.getElementById("tts-extra-model-row");
  const extraModel = document.getElementById("tts-extra-model");
  const extraVoiceListRow = document.getElementById("tts-extra-voice-list-row");
  const extraVoiceList = document.getElementById("tts-extra-voice-list");
  const extraHint = document.getElementById("tts-extra-hint");
  let ttsExtraInfo = null; // { defaults, endpoints } 从后端读取

  function showCredSection(provider) {
    Object.entries(credSections).forEach(([k, el]) => {
      if (el) el.style.display = k === provider ? "" : "none";
    });
    const isExtra = EXTRA_IDS.includes(provider);
    if (extraBox) extraBox.style.display = isExtra ? "" : "none";
    if (!isExtra) return;
    // 三家的请求地址/音色/密钥与「声音」下拉同步：下拉选的音色写入音色 ID 输入框
    const voiceId = voiceSel?.value || "";
    if (extraVoice) extraVoice.value = voiceId;
    if (extraModelRow) extraModelRow.style.display = provider === "fishaudio" ? "" : "none";
    const defEndpoint = ttsExtraInfo?.endpoints?.[provider] || "";
    if (extraEndpoint) extraEndpoint.placeholder = defEndpoint ? `留空用默认：${defEndpoint}` : "留空用内置默认地址";
    if (extraHint) {
      extraHint.textContent = provider === "fishaudio"
        ? "Fish Audio 模型默认 s2.1-pro-free；音色是声音模型 reference_id，可拉取声音库或手填。"
        : "请填入你自己的 API Key 后使用；默认音色已预填。「拉取音色」会在线获取可选音色供人工挑选。";
    }
  }

  function updateVoiceOptions(provider, savedId) {
    if (!voiceSel) return;
    const voices = allVoices[provider] || [];
    voiceSel.innerHTML = voices.map(v =>
      `<option value="${v.id}">${v.label}</option>`
    ).join("");
    if (savedId && voices.some(v => v.id === savedId)) {
      voiceSel.value = savedId;
    }
  }

  // 扩展区：声音下拉 ← 音色 ID 输入框（手填/拉取后同步到统一音色选择）
  function syncExtraVoiceFromInput() {
    if (!EXTRA_IDS.includes(providerSel.value)) return;
    const v = extraVoice?.value?.trim();
    if (v && voiceSel) voiceSel.value = v;
  }

  providerSel.addEventListener("change", () => {
    showCredSection(providerSel.value);
    updateVoiceOptions(providerSel.value);
    ttsAutosave?.schedule({ immediate: true });
  });

  // 手填音色 ID 时即时同步到「声音」下拉，保证保存的 ttsVoiceId 与扩展区一致
  extraVoice?.addEventListener("input", syncExtraVoiceFromInput);
  extraVoice?.addEventListener("blur", () => { syncExtraVoiceFromInput(); ttsAutosave?.schedule({ immediate: true }); });
  extraEndpoint?.addEventListener("input", () => ttsAutosave?.schedule());
  extraKey?.addEventListener("input", () => ttsAutosave?.schedule());
  extraModel?.addEventListener("input", () => ttsAutosave?.schedule());

  // 「拉取音色」：三家在线音色列表 → 下拉供人工选择；选择后写入音色 ID 与声音下拉
  const fetchVoicesBtn = document.getElementById("tts-extra-fetch");
  if (fetchVoicesBtn) {
    fetchVoicesBtn.addEventListener("click", async () => {
      const provider = providerSel.value;
      if (!EXTRA_IDS.includes(provider)) return;
      fetchVoicesBtn.disabled = true;
      const old = fetchVoicesBtn.textContent;
      fetchVoicesBtn.textContent = "拉取中…";
      if (extraVoiceListRow) extraVoiceListRow.style.display = "";
      if (extraVoiceList) extraVoiceList.innerHTML = '<option value="">拉取中…</option>';
      try {
        const resp = await fetch(`${API}/settings/tts/voices`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider,
            apiKey: extraKey?.value?.trim() || "",
            endpoint: extraEndpoint?.value?.trim() || "",
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.ok) throw new Error(data.error || "拉取失败");
        const voices = data.voices || [];
        if (!voices.length) {
          if (extraVoiceList) extraVoiceList.innerHTML = '<option value="">未获取到音色（可手填 ID）</option>';
          return;
        }
        if (extraVoiceList) {
          extraVoiceList.innerHTML = voices.map(v =>
            `<option value="${String(v.id).replace(/"/g, "&quot;")}">${String(v.label || v.id).replace(/</g, "&lt;")}</option>`
          ).join("");
          extraVoiceList.onchange = () => {
            if (extraVoice) extraVoice.value = extraVoiceList.value;
            syncExtraVoiceFromInput();
            ttsAutosave?.schedule({ immediate: true });
          };
        }
      } catch (e) {
        if (extraVoiceList) extraVoiceList.innerHTML = `<option value="">拉取失败：${String(e?.message || e).replace(/</g, "&lt;")}</option>`;
      } finally {
        fetchVoicesBtn.disabled = false;
        fetchVoicesBtn.textContent = old;
      }
    });
  }

  fetch(`${API}/settings/tts`).then(r => r.json()).then(({ tts, voices, extra }) => {
    if (voices) allVoices = voices;
    if (extra) ttsExtraInfo = extra;
    const provider = tts?.ttsProvider || "doubao";
    if (tts?.ttsProvider) providerSel.value = tts.ttsProvider;
    else providerSel.value = "doubao";
    updateVoiceOptions(provider, tts?.ttsVoiceId);
    setTtsVoiceId(voiceSel?.value || tts?.ttsVoiceId || null);
    // 回填三家已保存的自定义地址/音色/密钥/模型
    const cur = providerSel.value;
    if (EXTRA_IDS.includes(cur)) {
      const pref = cur; // listenhub / voicehue / fishaudio
      if (extraEndpoint) extraEndpoint.value = tts?.[`${pref}Endpoint`] || "";
      if (extraVoice) extraVoice.value = tts?.[`${pref}Voice`] || voiceSel?.value || "";
      if (extraKey) extraKey.value = tts?.[`${pref}Key`]?.value || "";
      if (extraModel) extraModel.value = tts?.fishaudioModel || "";
    }
    const appidEl = document.getElementById("tts-volcano-appid");
    if (appidEl && tts?.volcanoAppId?.value) appidEl.value = tts.volcanoAppId.value;
    if (doubaoKeyInput) doubaoKeyInput.value = typeof tts?.doubaoKey?.value === "string" ? tts.doubaoKey.value : "";
    const doubaoResourceEl = document.getElementById("tts-doubao-resource");
    if (doubaoResourceEl && tts?.doubaoResourceId) doubaoResourceEl.value = tts.doubaoResourceId;
    const rateEl = document.getElementById("tts-doubao-rate");
    if (rateEl) {
      const receivedRate = Number(tts?.doubaoSpeechRate ?? 20);
      const r = Number.isFinite(receivedRate) ? receivedRate : 20;
      rateEl.value = r;
      const rv = document.getElementById("tts-doubao-rate-val");
      if (rv) rv.textContent = r === 0 ? "正常" : (r > 0 ? "+" + r : String(r));
    }
    const baseurlEl = document.getElementById("tts-openai-baseurl");
    if (baseurlEl && tts?.openaiTtsBaseURL) baseurlEl.value = tts.openaiTtsBaseURL;
    showCredSection(provider);
  }).catch(() => {});

  showCredSection(providerSel.value);

  function collectTTSBody() {
    const body = { ttsProvider: providerSel.value };
    const voiceId = voiceSel?.value?.trim();
    if (voiceId) body.ttsVoiceId = voiceId;
    const fields = [
      ["tts-minimax-key", "minimaxKey"],
      ["tts-doubao-key", "doubaoKey"],
      ["tts-doubao-resource", "doubaoResourceId"],
      ["tts-openai-key", "openaiTtsKey"],
      ["tts-openai-baseurl", "openaiTtsBaseURL"],
      ["tts-elevenlabs-key", "elevenLabsKey"],
      ["tts-volcano-appid", "volcanoAppId"],
      ["tts-volcano-token", "volcanoToken"],
    ];
    // 三家扩展平台的自定义地址/音色/密钥/模型（当前选中哪家才写对应字段）
    if (EXTRA_IDS.includes(providerSel.value)) {
      const pref = providerSel.value;
      const endpoint = extraEndpoint?.value?.trim();
      const voice = extraVoice?.value?.trim() || voiceId;
      const key = extraKey?.value?.trim();
      if (endpoint) body[`${pref}Endpoint`] = endpoint;
      if (voice) body[`${pref}Voice`] = voice;
      if (key) body[`${pref}Key`] = key;
      if (pref === "fishaudio") {
        const model = extraModel?.value?.trim();
        if (model) body.fishaudioModel = model;
      }
      // 音色 ID 输入框的值优先作为全局 ttsVoiceId
      if (voice) body.ttsVoiceId = voice;
    }
    for (const [id, key] of fields) {
      const value = document.getElementById(id)?.value?.trim();
      if (value) body[key] = value;
    }
    const rate = document.getElementById("tts-doubao-rate")?.value;
    if (rate != null) body.doubaoSpeechRate = rate;
    return body;
  }

  async function saveTTSSettings() {
    const body = collectTTSBody();
    const response = await fetch(`${API}/settings/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || "语音合成配置保存失败");
    setTtsVoiceId(body.ttsVoiceId || getTtsVoiceId());
    const secretFields = ["tts-minimax-key", "tts-openai-key", "tts-elevenlabs-key", "tts-volcano-token"];
    for (const id of secretFields) {
      const el = document.getElementById(id);
      const bodyKey = {
        "tts-minimax-key": "minimaxKey",
        "tts-openai-key": "openaiTtsKey",
        "tts-elevenlabs-key": "elevenLabsKey",
        "tts-volcano-token": "volcanoToken",
      }[id];
      if (el && body[bodyKey] && el.value.trim() === body[bodyKey]) el.value = "";
    }
    return { message: "语音合成配置已自动保存" };
  }

  if (createAutosave) {
    ttsAutosave = createAutosave(saveTTSSettings, { feedback });

    const ttsTextInputs = [
      "tts-minimax-key",
      "tts-doubao-key",
      "tts-doubao-resource",
      "tts-openai-key",
      "tts-openai-baseurl",
      "tts-elevenlabs-key",
      "tts-volcano-appid",
      "tts-volcano-token",
    ].map(id => document.getElementById(id)).filter(Boolean);
    for (const el of ttsTextInputs) {
      el.addEventListener("input", () => ttsAutosave.schedule());
      el.addEventListener("blur", () => ttsAutosave.schedule({ immediate: true }));
    }
  }

  if (testBtn) {
    testBtn.addEventListener("click", async () => {
      testBtn.disabled = true;
      if (testStatus) testStatus.textContent = "保存配置中…";
      try {
        if (ttsAutosave) {
          const saved = await ttsAutosave.schedule({ immediate: true });
          if (!saved) throw new Error("语音合成配置保存失败，请检查配置后重试");
        } else {
          await saveTTSSettings();
        }
        if (testStatus) testStatus.textContent = "合成中…";
        const ttsResp = await fetch(`${API}/tts/stream`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: "你好，这是一段语音合成测试，听起来清晰自然吗？" }),
        });
        if (!ttsResp.ok) {
          let errMsg = `合成失败（HTTP ${ttsResp.status}）`;
          try { const j = await ttsResp.json(); errMsg = j.error || errMsg; } catch {}
          if (testStatus) testStatus.textContent = errMsg;
          return;
        }
        const ttsBlob = await ttsResp.blob();
        if (ttsBlob.size === 0) {
          if (testStatus) testStatus.textContent = "合成失败：接口返回空数据，请检查 API Key 和账户配置。";
          return;
        }
        const ttsUrl = URL.createObjectURL(ttsBlob);
        const ttsAudio = new Audio(ttsUrl);
        ttsAudio.onended = () => { URL.revokeObjectURL(ttsUrl); if (testStatus) testStatus.textContent = ""; };
        ttsAudio.onerror = () => { URL.revokeObjectURL(ttsUrl); if (testStatus) testStatus.textContent = "播放失败"; };
        await applyOutputSink(ttsAudio).catch(() => {}); // 试听也走同一输出路由
        await ttsAudio.play();
        if (testStatus) testStatus.textContent = "播放中";
        setTimeout(() => { if (testStatus && testStatus.textContent === "播放中") testStatus.textContent = ""; }, 8000);
      } catch (error) {
        if (testStatus) testStatus.textContent = error?.message || "失败 — 请检查配置和 API Key";
      } finally {
        testBtn.disabled = false;
      }
    });
  }
}

// ── Settings modal ──
(function initSettings() {
  const settingsBtn     = document.getElementById("settings-btn");
  const overlay         = document.getElementById("settings-overlay");
  const closeBtn        = document.getElementById("settings-close");
  const autosaveStatus  = document.getElementById("settings-autosave-status");
  const autosaveStatusText = document.getElementById("settings-autosave-status-text");
  const providerSelect  = document.getElementById("settings-provider-select");
  const apiFormatSelect = document.getElementById("settings-api-format");
  const customReasoningSelect = document.getElementById("settings-custom-reasoning-control");
  const modelSelect     = document.getElementById("settings-model-select");
  const refreshModelsBtn = document.getElementById("settings-refresh-models");
  const modelCatalogStatus = document.getElementById("settings-model-catalog-status");
  const modelCatalogStatusRow = document.getElementById("settings-model-catalog-status-row");
  const officialCustomModelInput = document.getElementById("settings-official-custom-model");
  const llmKeyInput     = document.getElementById("settings-llm-key");
  const llmKeyToggle    = document.getElementById("settings-llm-key-toggle");
  const llmFeedback     = document.getElementById("settings-llm-feedback");
  const agentNameInput  = document.getElementById("settings-agent-name");
  const agentNameFeedback = document.getElementById("settings-agent-name-feedback");
  const tempSlider      = document.getElementById("settings-temperature");
  const tempVal         = document.getElementById("settings-temperature-val");
  const tempFeedback    = document.getElementById("settings-temperature-feedback");
  const thinkingToggle  = document.getElementById("settings-thinking"); // 旧版 checkbox（兼容）
  // Codex 式思考强度滑块
  const thinkingRail = document.getElementById("thinking-rail");
  const thinkingFill = document.getElementById("thinking-fill");
  const thinkingKnob = document.getElementById("thinking-knob");
  const thinkingAvatar = document.getElementById("thinking-avatar");
  const thinkingName = document.getElementById("thinking-level-name");
  const thinkingSub = document.getElementById("thinking-level-sub");
  const thinkingWarning = document.getElementById("thinking-warning");
  const thinkingHint    = document.getElementById("settings-thinking-hint");
  const thinkingFeedback = document.getElementById("settings-thinking-feedback");
  const contextRange = document.getElementById("settings-context-range");
  const chatContextSlider = document.getElementById("settings-chat-context-limit");
  const chatContextVal = document.getElementById("settings-chat-context-limit-val");
  const toolContextSlider = document.getElementById("settings-tool-context-limit");
  const toolContextVal = document.getElementById("settings-tool-context-limit-val");
  const contextWindowFeedback = document.getElementById("settings-context-window-feedback");
  const minimaxKeyInput = document.getElementById("settings-minimax-key");
  const minimaxFeedback = document.getElementById("settings-minimax-feedback");
  const socialFeedback  = document.getElementById("settings-social-feedback");
  const voiceFeedback   = document.getElementById("settings-voice-feedback");
  const voiceThreshSlider = document.getElementById("settings-voice-threshold");
  const voiceThreshVal    = document.getElementById("settings-voice-threshold-val");
  const voiceMicSelect    = document.getElementById("voice-mic-select");
  const voiceLangSelect   = document.getElementById("voice-lang-select");
  const voiceRefreshMicsBtn = document.getElementById("voice-refresh-mics");
  const voiceMicStatus    = document.getElementById("voice-mic-status");
  const voiceOutputSelect    = document.getElementById("voice-output-select");
  const voiceRefreshOutputsBtn = document.getElementById("voice-refresh-outputs");
  const voiceOutputStatus    = document.getElementById("voice-output-status");
  // 融合版：人格 / 浏览器模式 / 内置能力状态（审理决策要求补进设置页）
  const personaSelect        = document.getElementById("settings-persona-select");
  const personaFeedback      = document.getElementById("settings-persona-feedback");
  const browserModeSelect    = document.getElementById("settings-browser-mode-select");
  const browserModeFeedback  = document.getElementById("settings-browser-mode-feedback");
  const localModelsToggle    = document.getElementById("settings-local-models-toggle");
  const localModelsFeedback  = document.getElementById("settings-local-models-feedback");
  const builtinCapList       = document.getElementById("builtin-capabilities-list");
  const volcAsrKeyInput      = document.getElementById("voice-volc-apikey");
  const volcAsrKeyToggle     = document.getElementById("voice-volc-apikey-toggle");
  const mapKeyInput          = document.getElementById("settings-amap-key");
  const mapKeyToggle         = document.getElementById("settings-amap-key-toggle");
  const mapSecurityInput     = document.getElementById("settings-amap-security");
  const mapSecurityToggle    = document.getElementById("settings-amap-security-toggle");
  const clearMapBtn          = document.getElementById("settings-clear-map");
  const mapFeedback          = document.getElementById("settings-map-feedback");
  const heartbeatToggle      = document.getElementById("settings-heartbeat-enabled");
  const heartbeatInterval    = document.getElementById("settings-heartbeat-interval");
  const heartbeatFeedback    = document.getElementById("settings-heartbeat-feedback");

  if (!settingsBtn || !overlay) return;

  let cachedProviders = null;
  let cachedMinimax = { configured: false };
  let modelCatalogRequestId = 0;

  function syncContextWindowControls(changed = "load") {
    let chatMessageLimit = Math.min(40, Math.max(1, Number(chatContextSlider?.value) || 20));
    let toolCallLimit = Math.min(40, Math.max(0, Number(toolContextSlider?.value) || 0));
    if (toolCallLimit >= chatMessageLimit) {
      toolCallLimit = Math.max(0, chatMessageLimit - 1);
    }
    if (chatContextSlider) chatContextSlider.value = String(chatMessageLimit);
    if (toolContextSlider) {
      toolContextSlider.value = String(toolCallLimit);
      toolContextSlider.setAttribute("aria-valuemax", String(Math.max(0, chatMessageLimit - 1)));
    }
    if (chatContextVal) chatContextVal.textContent = t("format.items", { count: chatMessageLimit });
    if (toolContextVal) toolContextVal.textContent = t("format.items", { count: toolCallLimit });
    if (contextRange) {
      contextRange.style.setProperty("--chat-context-position", `${chatMessageLimit / 40 * 100}%`);
      contextRange.style.setProperty("--tool-context-position", `${toolCallLimit / 40 * 100}%`);
      contextRange.dataset.activeHandle = changed;
    }
  }
  let cachedLlm = null;
  let llmKeyVisible = false;
  let volcAsrKeyVisible = false;
  const agentNameRe = /^[一-龥A-Za-z0-9 _-]+$/;
  const CUSTOM_MODEL_VALUE = "__custom_model__";
  const feedbackTimers = new WeakMap();
  const autosaveControllers = new Set();
  const autosaveErrors = new Map();
  let activeAutosaves = 0;
  let autosaveIdleTimer = null;
  let settingsOpenRequestId = 0;
  let settingsCloseTimer = null;

  overlay.querySelectorAll(".settings-nav-item").forEach(btn => {
    btn.addEventListener("click", () => {
      // 记录切换方向，让右侧内容按“前进/后退”方向滑入
      const navItems = [...overlay.querySelectorAll(".settings-nav-item")];
      const prevIndex = navItems.findIndex(b => b.classList.contains("active"));
      const nextIndex = navItems.indexOf(btn);
      const contentEl = overlay.querySelector(".settings-content");
      if (contentEl) {
        contentEl.dataset.dir = nextIndex === prevIndex ? "same" : (nextIndex > prevIndex ? "next" : "prev");
      }
      overlay.querySelectorAll(".settings-nav-item").forEach(b => b.classList.remove("active"));
      overlay.querySelectorAll(".settings-tab").forEach(t => t.classList.remove("active"));
      btn.classList.add("active");
      const tab = btn.dataset.tab;
      overlay.querySelector(`.settings-tab[data-tab="${tab}"]`)?.classList.add("active");
      if (tab === "social") loadSocialSettings();
      if (tab === "security") loadSecuritySettings();
      if (tab === "computer") loadComputerControlStatus();
      if (tab === "mcp") { loadMcpSettings(); loadSettings(); }
      if (tab === "mijia") loadMijiaStatus();
      if (tab === "advanced") {
        loadHeartbeatSettings();
        loadMapSettings();
      }
      if (tab === "update") loadUpdateSettings();
    });
  });

  // ── 电脑控制 tab：状态展示 + 执行器开关（内置键鼠 / 可选 OpenSkydive）+ 打开悬浮窗 ──
  const ccOpenSkydiveToggle = document.getElementById("cc-openskydive-toggle");
  const ccOpenSkydiveFeedback = document.getElementById("cc-openskydive-feedback");
  async function loadComputerControlStatus() {
    const dot = document.getElementById("cc-status-dot");
    const text = document.getElementById("cc-status-text");
    const badge = document.getElementById("cc-mode-badge");
    const sub = document.getElementById("cc-status-sub");
    const platformHint = document.getElementById("cc-platform-hint");
    if (!dot || !text) return;
    dot.className = "cc-status-dot";
    text.textContent = "正在检测…";
    try {
      const resp = await fetch(`${API}/computer-control/status`);
      const r = await resp.json();
      const mode = r?.mode || (r?.supported ? "native" : "fallback");
      const useOpenSkydive = r?.useOpenSkydive === true;
      if (ccOpenSkydiveToggle) ccOpenSkydiveToggle.checked = useOpenSkydive;
      if (mode === "fallback") {
        dot.classList.add(r?.status === "fallback-error" ? "error" : "fallback");
        if (useOpenSkydive) {
          text.textContent = "OpenSkydive 未连接 · 已用内置键鼠";
          badge.textContent = "内置执行器";
          sub.textContent = "已开启 OpenSkydive，但 OpenSkydive 服务尚未就绪；当前自动使用内置键鼠执行器（看屏幕 + 点击 + 输入）";
        } else {
          text.textContent = "内置键鼠已就绪";
          badge.textContent = "内置执行器";
          sub.textContent = "看屏幕 + 点击 + 输入 · 本地直接执行，不额外消耗模型额度";
        }
      } else if (mode === "native" && (r?.status === "connected" || r?.supported === true)) {
        dot.classList.add("connected");
        text.textContent = "OpenSkydive 已就绪";
        badge.textContent = "原生模式";
        sub.textContent = `已连接 · ${r?.toolCount || 0} 个工具可用（observe / act）· 注意：会加快额度消耗`;
      } else {
        dot.classList.add("error");
        text.textContent = "未连接";
        badge.textContent = mode === "native" ? "原生模式" : "内置执行器";
        sub.textContent = "请检查执行器配置后重试";
      }
      if (platformHint) {
        platformHint.textContent = `当前平台：${r?.platform || "未知"}。默认使用 Ella 内置键鼠执行器（Windows / macOS / Linux 均可直接看屏幕、点击、输入，本地执行不额外消耗模型额度）；也可在上方开启内置的 OpenSkydive 原生执行器（会增加额度消耗）。`;
      }
    } catch (e) {
      dot.classList.add("error");
      text.textContent = "状态检测失败";
      badge.textContent = "—";
      sub.textContent = String(e?.message || e || "请稍后重试");
    }
  }
  ccOpenSkydiveToggle?.addEventListener("change", async () => {
    const want = ccOpenSkydiveToggle.checked;
    ccOpenSkydiveToggle.disabled = true;
    if (ccOpenSkydiveFeedback) {
      ccOpenSkydiveFeedback.textContent = "正在保存…";
      ccOpenSkydiveFeedback.style.color = "";
    }
    try {
      const res = await fetch(`${API}/settings/computer-control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ useOpenSkydive: want }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "保存失败");
      if (ccOpenSkydiveFeedback) {
        ccOpenSkydiveFeedback.textContent = want
          ? "已开启：OpenSkydive 未连接/不可用时仍自动使用内置键鼠；开启 OpenSkydive 会明显加快额度消耗"
          : "已关闭：使用 Ella 内置键鼠执行器（本地直接执行，不额外消耗模型额度）";
        ccOpenSkydiveFeedback.style.color = want ? "var(--warm, #e0a64d)" : "var(--ok, #4caf50)";
      }
      await loadComputerControlStatus();
    } catch (err) {
      ccOpenSkydiveToggle.checked = !want;
      if (ccOpenSkydiveFeedback) {
        ccOpenSkydiveFeedback.textContent = err?.message || "保存失败";
        ccOpenSkydiveFeedback.style.color = "var(--err, #e55)";
      }
    } finally {
      ccOpenSkydiveToggle.disabled = false;
    }
  });
  document.getElementById("cc-open-btn")?.addEventListener("click", () => {
    if (window.ella?.openComputerControl) window.ella.openComputerControl();
  });
  const builtinBrowserFeedback = document.getElementById("builtin-browser-feedback");
  document.getElementById("builtin-browser-open-btn")?.addEventListener("click", async () => {
    if (!window.ella?.openBuiltinBrowser) {
      showFeedback(builtinBrowserFeedback, "当前不是 Electron 桌面环境", true);
      return;
    }
    try {
      await window.ella.openBuiltinBrowser();
      showFeedback(builtinBrowserFeedback, "内置浏览器已打开");
    } catch (err) {
      showFeedback(builtinBrowserFeedback, `打开失败：${err?.message || err}`, true);
    }
  });
  document.getElementById("builtin-browser-close-btn")?.addEventListener("click", async () => {
    try {
      await window.ella?.closeBuiltinBrowser?.();
      showFeedback(builtinBrowserFeedback, "内置浏览器已隐藏");
    } catch (err) {
      showFeedback(builtinBrowserFeedback, `隐藏失败：${err?.message || err}`, true);
    }
  });

  // ── 外部浏览器控制（Google Chrome / Microsoft Edge via CDP）──
  const browserBackendSelect = document.getElementById("settings-browser-backend");
  const browserFeedback = document.getElementById("settings-browser-feedback");
  const browserChromeRow = document.getElementById("browser-chrome-row");
  const browserEdgeRow = document.getElementById("browser-edge-row");
  const chromePathInput = document.getElementById("settings-chrome-path");
  const chromePortInput = document.getElementById("settings-chrome-port");
  const edgePathInput = document.getElementById("settings-edge-path");
  const edgePortInput = document.getElementById("settings-edge-port");
  const refreshBrowserBackendRows = () => {
    const v = browserBackendSelect?.value;
    if (browserChromeRow) browserChromeRow.hidden = v !== "chrome";
    if (browserEdgeRow) browserEdgeRow.hidden = v !== "edge";
  };
  async function loadBrowserBackendSettings() {
    try {
      const d = await fetch(`${API}/settings/browser-backend`).then(r => r.json());
      if (!d?.ok) return;
      if (browserBackendSelect) browserBackendSelect.value = d.backend || "embedded";
      if (chromePathInput) chromePathInput.value = d.settings?.chromePath || "";
      if (chromePortInput) chromePortInput.value = d.settings?.chromePort || 9222;
      if (edgePathInput) edgePathInput.value = d.settings?.edgePath || "";
      if (edgePortInput) edgePortInput.value = d.settings?.edgePort || 9223;
      refreshBrowserBackendRows();
    } catch {}
  }
  async function saveBrowserBackendSettings() {
    if (!browserBackendSelect) return;
    refreshBrowserBackendRows();
    try {
      const body = {
        backend: browserBackendSelect.value,
        chromePath: chromePathInput?.value || "",
        edgePath: edgePathInput?.value || "",
        chromePort: Number(chromePortInput?.value) || 9222,
        edgePort: Number(edgePortInput?.value) || 9223,
      };
      const r = await fetch(`${API}/settings/browser-backend`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok || !d?.ok) throw new Error(d?.error || `HTTP ${r.status}`);
      const label = browserBackendSelect.options[browserBackendSelect.selectedIndex]?.text || d.backend;
      showFeedback(browserFeedback, `已切换为 ${label}，浏览器工具将自动连接`);
    } catch (err) {
      showFeedback(browserFeedback, `保存失败：${err?.message || err}`, true);
    }
  }
  browserBackendSelect?.addEventListener("change", saveBrowserBackendSettings);
  for (const el of [chromePathInput, chromePortInput, edgePathInput, edgePortInput]) {
    el?.addEventListener("change", saveBrowserBackendSettings);
  }
  loadBrowserBackendSettings();

  function showFeedback(el, msg, isError = false, { persistent = isError } = {}) {
    if (!el) return;
    const previousTimer = feedbackTimers.get(el);
    if (previousTimer) clearTimeout(previousTimer);
    el.textContent = msg;
    el.className = "settings-feedback" + (isError ? " error" : "");
    if (!persistent && msg) {
      const timer = setTimeout(() => {
        el.textContent = "";
        el.className = "settings-feedback";
        feedbackTimers.delete(el);
      }, 3000);
      feedbackTimers.set(el, timer);
    }
  }

  function setAutosaveStatus(state, text) {
    if (autosaveStatus) autosaveStatus.dataset.state = state;
    if (autosaveStatusText) autosaveStatusText.textContent = text;
  }

  function refreshAutosaveStatus({ recentlySaved = false } = {}) {
    if (autosaveIdleTimer) {
      clearTimeout(autosaveIdleTimer);
      autosaveIdleTimer = null;
    }
    if (activeAutosaves > 0) {
      setAutosaveStatus("saving", "正在保存…");
      return;
    }
    if (autosaveErrors.size > 0) {
      setAutosaveStatus("error", "自动保存失败 · 请检查");
      return;
    }
    if (recentlySaved) {
      setAutosaveStatus("saved", "已自动保存");
      autosaveIdleTimer = setTimeout(() => {
        setAutosaveStatus("idle", "所有更改自动保存");
        autosaveIdleTimer = null;
      }, 2200);
      return;
    }
    setAutosaveStatus("idle", "所有更改自动保存");
  }

  function createSettingsAutosave(save, {
    delay = 700,
    feedback = null,
    pendingMessage = "正在保存…",
    successMessage = "已自动保存",
  } = {}) {
    let timer = null;
    let running = false;
    let inFlight = null;
    let queued = false;
    let pending = false;

    const controller = {
      schedule({ immediate = false } = {}) {
        pending = true;
        if (running) {
          queued = true;
          return inFlight;
        }
        if (timer) clearTimeout(timer);
        if (immediate) {
          timer = null;
          return controller.flush();
        } else {
          timer = setTimeout(() => {
            timer = null;
            void controller.flush();
          }, delay);
        }
      },
      flush() {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (running) {
          return inFlight;
        }
        if (!pending && !queued) return Promise.resolve(!autosaveErrors.has(controller));
        running = true;
        inFlight = (async () => {
          let didSave = false;
          do {
            queued = false;
            pending = false;
            activeAutosaves += 1;
            showFeedback(feedback, pendingMessage, false, { persistent: true });
            refreshAutosaveStatus();
            try {
              const result = await save();
              if (result?.skipped) {
                showFeedback(feedback, result.message || "", false, { persistent: Boolean(result.message) });
              } else {
                autosaveErrors.delete(controller);
                showFeedback(feedback, result?.message || successMessage);
                didSave = true;
              }
            } catch (error) {
              const message = error?.message || "自动保存失败";
              autosaveErrors.set(controller, message);
              showFeedback(feedback, message, true);
            } finally {
              activeAutosaves = Math.max(0, activeAutosaves - 1);
            }
          } while (queued || pending);
          running = false;
          refreshAutosaveStatus({ recentlySaved: didSave && !autosaveErrors.has(controller) });
          return didSave && !autosaveErrors.has(controller);
        })();
        return inFlight;
      },
    };
    autosaveControllers.add(controller);
    return controller;
  }

  function bindDebouncedAutosave(elements, controller, { event = "input" } = {}) {
    for (const el of elements.filter(Boolean)) {
      el.addEventListener(event, () => controller.schedule());
      if (event === "input") {
        el.addEventListener("blur", () => controller.schedule({ immediate: true }));
      }
    }
  }

  function flushPendingAutosaves() {
    return Promise.all([...autosaveControllers].map(controller => controller.flush()));
  }

  const localPreferenceAutosave = createSettingsAutosave(async () => ({
    message: "界面偏好已自动保存",
  }), { delay: 0 });

  themeSwitcher?.querySelectorAll(".theme-dot").forEach(el => {
    el.addEventListener("click", () => localPreferenceAutosave.schedule({ immediate: true }));
  });

  function refreshConfigSummary({ llm, minimax }) {
    const cfgLlm = document.getElementById("settings-cfg-llm");
    const cfgLlmDot = document.getElementById("settings-cfg-llm-dot");
    const cfgMedia = document.getElementById("settings-cfg-media");
    const cfgMediaDot = document.getElementById("settings-cfg-media-dot");
    if (cfgLlm) cfgLlm.textContent = `${llm.provider || "—"} · ${llm.model || "—"} · ${llm.apiFormat || "responses"}`;
    if (cfgLlmDot) {
      cfgLlmDot.textContent = "●";
      cfgLlmDot.className = `settings-config-dot ${llm.activated ? "active" : "inactive"}`;
      cfgLlmDot.title = llm.activated ? "Running" : "Inactive";
    }
    if (cfgMedia) cfgMedia.textContent = `minimax · ${minimax.configured ? "configured" : "not configured"}`;
    if (cfgMediaDot) {
      cfgMediaDot.textContent = "●";
      cfgMediaDot.className = `settings-config-dot ${minimax.configured ? "active" : "inactive"}`;
    }
  }

  function escapeHtml(text) {
    return String(text ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function syncOfficialCustomModelRow() {
    const customRow = document.getElementById("settings-official-custom-model-row");
    if (!customRow || !modelSelect) return;
    customRow.style.display = modelSelect.value === CUSTOM_MODEL_VALUE ? "" : "none";
  }

  function populateModelSelect(models, current) {
    if (!modelSelect || !models) return;
    const list = Array.isArray(models) ? models.filter(m => m?.id) : [];
    const currentModel = String(current || "").trim();
    const hasCurrent = currentModel && list.some(m => m.id === currentModel);
    modelSelect.innerHTML = list
      .map(m => `<option value="${escapeHtml(m.id)}"${m.deprecated ? " data-deprecated" : ""}>${escapeHtml(m.label || m.id)}</option>`)
      .concat(`<option value="${CUSTOM_MODEL_VALUE}">手动输入模型名…</option>`)
      .join("");
    if (hasCurrent) {
      modelSelect.value = currentModel;
      if (officialCustomModelInput) officialCustomModelInput.value = "";
    } else if (currentModel) {
      modelSelect.value = CUSTOM_MODEL_VALUE;
      if (officialCustomModelInput) officialCustomModelInput.value = currentModel;
    }
    syncOfficialCustomModelRow();
  }

  function populateProviderSelect(providers, current) {
    if (!providerSelect || !providers) return;
    const selected = current || providerSelect.value || "auto";
    const options = [`<option value="auto">Auto-detect</option>`]
      .concat(Object.entries(providers).map(([id, provider]) => {
        const label = provider.label || id;
        return `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`;
      }));
    providerSelect.innerHTML = options.join("");
    providerSelect.value = providers[selected] || selected === "auto" ? selected : "auto";
  }

  // 模型卡槽：展示所有已配置 provider（API key 已填的），点击卡片切换激活模型。
  // 参考 OpenCode/TRAE 的多模型槽位：一个厂商一个卡，显示厂商+模型+激活态。
  const PROVIDER_ICONS = {
    deepseek: "🔷", minimax: "🟣", mimo: "⚡", openai: "🟢",
    moonshot: "🌙", dashscope: "🔶", bigmodel: "🔵", custom: "🔧", auto: "🤖",
  };
  // 模型显示名（重命名）存本地：不污染后端 provider 配置结构，换设备会重置为官方代号。
  function getModelDisplayName(providerId) {
    try { return localStorage.getItem(`ella.modelName.${providerId}`) || ""; } catch { return ""; }
  }
  function setModelDisplayName(providerId, name) {
    try {
      const v = String(name || "").trim();
      if (v) localStorage.setItem(`ella.modelName.${providerId}`, v);
      else localStorage.removeItem(`ella.modelName.${providerId}`);
    } catch {}
  }
  // ── 模型与 API Key：左列表选厂商，右详情填 Key / 切换 ──────────────────────
  // 唯一入口：不再有「API Key 行」和「模型卡槽」两份重复的厂商列表。
  const ALL_SLOT_ORDER = ["deepseek", "minimax", "mimo", "moonshot", "dashscope", "bigmodel", "openai", "custom"];
  const provListEl = document.getElementById("prov-list");
  const provDetailEl = document.getElementById("prov-detail");
  const provCountEl = document.getElementById("prov-count");
  const apiKeyFeedback = document.getElementById("apikey-feedback");
  const API_KEY_VISIBLE = new Set();
  let selectedProviderId = null;

  // 详情面板重绘后重播入场动画（先摘 class、强制回流、再加回）。
  function restartEnter(el) {
    if (!el) return;
    el.classList.remove("is-enter");
    void el.offsetWidth;
    el.classList.add("is-enter");
  }

  function activeProviderId() {
    return String(cachedLlm?.provider || "auto").toLowerCase();
  }

  // 排序：使用中 → 已配置 → 未配置；同档保持原有厂商顺序（sort 在现代引擎里是稳定的）。
  function orderedProviderIds() {
    const ids = ALL_SLOT_ORDER.filter(id => cachedProviders?.[id]);
    const rank = id => (id === activeProviderId() ? 0 : cachedProviders[id].configured ? 1 : 2);
    return ids.sort((a, b) => rank(a) - rank(b));
  }

  const PROVIDER_STATE_LABEL = { active: "使用中", ok: "已配置", none: "未配置" };

  function renderProviderList() {
    if (!provListEl || !cachedProviders) return;
    const ids = orderedProviderIds();
    const activeId = activeProviderId();
    if (!selectedProviderId || !cachedProviders[selectedProviderId]) {
      selectedProviderId = ids.includes(activeId)
        ? activeId
        : (ids.find(id => cachedProviders[id].configured) || ids[0] || null);
    }
    if (provCountEl) {
      const configured = ids.filter(id => cachedProviders[id].configured).length;
      provCountEl.textContent = ids.length ? `${configured}/${ids.length} 已配置` : "";
    }
    provListEl.innerHTML = ids.map(id => {
      const p = cachedProviders[id];
      const state = id === activeId ? "active" : p.configured ? "ok" : "none";
      const model = id === "custom" ? (p.model || "自定义端点") : (p.model || p.defaultModel || "—");
      const name = getModelDisplayName(id) || p.label || id;
      return `<div class="conn-row${id === selectedProviderId ? " is-selected" : ""}" data-provider="${escapeHtml(id)}" role="option" tabindex="0" aria-selected="${id === selectedProviderId}" title="${escapeHtml(name)} · ${PROVIDER_STATE_LABEL[state]}">
        <span class="conn-icon">${PROVIDER_ICONS[id] || "🔹"}</span>
        <span class="conn-row-main">
          <span class="conn-row-name">${escapeHtml(name)}</span>
          <span class="conn-row-sub">${escapeHtml(model)}</span>
        </span>
        <span class="conn-dot is-${state}"></span>
      </div>`;
    }).join("");
  }

  function renderProviderDetail({ animate = false } = {}) {
    if (!provDetailEl) return;
    const id = selectedProviderId;
    const p = id ? cachedProviders?.[id] : null;
    if (!p) {
      provDetailEl.innerHTML = '<div class="conn-empty">左侧选择一个厂商</div>';
      return;
    }
    const isActive = id === activeProviderId();
    const state = isActive ? "active" : p.configured ? "ok" : "none";
    const shown = API_KEY_VISIBLE.has(id);
    const displayName = getModelDisplayName(id);
    const model = id === "custom" ? (p.model || "未设置") : (p.model || p.defaultModel || "—");
    provDetailEl.innerHTML = `
      <div class="d-head">
        <span class="conn-icon lg">${PROVIDER_ICONS[id] || "🔹"}</span>
        <div class="d-title">
          <div class="d-name" id="prov-detail-name">${escapeHtml(p.label || id)}${displayName ? ` <em>${escapeHtml(displayName)}</em>` : ""}</div>
          <div class="d-sub">${escapeHtml(model)} · ${escapeHtml(p.apiFormat || "chat-completions")}</div>
        </div>
        <span class="conn-badge is-${state}">${PROVIDER_STATE_LABEL[state]}</span>
      </div>
      <div class="d-grid">
        <label class="d-label" for="prov-key-input">API Key</label>
        <div class="d-secret">
          <input class="d-input" id="prov-key-input" type="${shown ? "text" : "password"}" value="${escapeHtml(p.apiKey || "")}" autocomplete="new-password" spellcheck="false" placeholder="${id === "custom" ? "自定义端点可留空" : `粘贴 ${escapeHtml(p.label || id)} API Key`}">
          <button class="d-eye" data-act="eye" type="button" aria-label="${shown ? "隐藏" : "显示"} API Key" title="${shown ? "隐藏" : "显示"} API Key">${shown ? "◉" : "◎"}</button>
        </div>
      </div>
      <div class="d-actions">
        <button class="d-btn primary" data-act="save" type="button">保存 Key</button>
        <button class="d-btn" data-act="use" type="button" ${p.configured && !isActive ? "" : "disabled"}>${isActive ? "当前使用中" : "设为当前"}</button>
        <button class="d-btn ghost" data-act="rename" type="button">重命名</button>
      </div>
      <p class="d-note">${id === "custom"
        ? "自定义端点的 Base URL 与模型在下方「高级」里填写。"
        : "Key 只保存在本机；保存后会自动设为当前模型。"}</p>`;
    if (animate) restartEnter(provDetailEl);
  }

  // 重命名只改本地显示名，不动后端 provider 配置（沿用原有 localStorage 方案）。
  function startProviderRename(id) {
    const nameEl = document.getElementById("prov-detail-name");
    const p = cachedProviders?.[id];
    if (!nameEl || !p || nameEl.querySelector("input")) return;
    const input = document.createElement("input");
    input.type = "text";
    input.className = "d-name-input";
    input.value = getModelDisplayName(id) || p.label || id;
    input.setAttribute("data-i18n-ignore", "");
    nameEl.textContent = "";
    nameEl.appendChild(input);
    input.focus();
    input.select();
    let committed = false;
    const commit = (save) => {
      if (committed) return; // Enter 与 blur 会连续触发，只提交一次
      committed = true;
      const next = input.value;
      if (save) setModelDisplayName(id, next);
      renderProviderList();
      renderProviderDetail();
      if (save) showFeedback(apiKeyFeedback, next.trim() ? "已重命名" : "已恢复官方名");
    };
    input.addEventListener("keydown", ev => {
      ev.stopPropagation();
      if (ev.key === "Enter") { ev.preventDefault(); commit(true); }
      else if (ev.key === "Escape") { ev.preventDefault(); commit(false); }
    });
    input.addEventListener("blur", () => commit(true), { once: true });
  }

  async function providerAction(act) {
    const id = selectedProviderId;
    const p = cachedProviders?.[id];
    if (!p) return;
    if (act === "eye") {
      API_KEY_VISIBLE.has(id) ? API_KEY_VISIBLE.delete(id) : API_KEY_VISIBLE.add(id);
      renderProviderDetail();
      return;
    }
    if (act === "rename") { startProviderRename(id); return; }
    if (act === "use") {
      try {
        const resp = await fetch(`${API}/settings/model`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: id, model: p.model, apiKey: p.apiKey, apiFormat: p.apiFormat }),
        });
        const result = await resp.json().catch(() => ({}));
        const ok = resp.ok && result.ok !== false;
        showFeedback(apiKeyFeedback, ok ? `已切换到 ${p.label || id}` : (result.error || "切换失败"), !ok);
        if (ok) await loadSettings();
      } catch (e) { showFeedback(apiKeyFeedback, e?.message || "切换失败", true); }
      return;
    }
    if (act === "save") {
      const input = document.getElementById("prov-key-input");
      const apiKey = String(input?.value || "").trim();
      if (id === "custom") {
        showFeedback(apiKeyFeedback, "自定义端点请在下方「高级」中填写 Base URL 与模型名", true);
        document.querySelector(".settings-advanced-details")?.setAttribute("open", "");
        return;
      }
      if (!apiKey) {
        showFeedback(apiKeyFeedback, `请先粘贴 ${p.label || id} 的 API Key`, true);
        input?.focus();
        return;
      }
      try {
        const resp = await fetch(`${API}/settings/model`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            provider: id,
            apiKey,
            model: p.model || p.defaultModel,
            apiFormat: p.apiFormat || "chat-completions",
          }),
        });
        const result = await resp.json().catch(() => ({}));
        if (!resp.ok || result.ok === false) throw new Error(result.error || "保存失败");
        showFeedback(apiKeyFeedback, `已保存 ${p.label || id} 的 API Key，并设为当前模型`);
        await loadSettings();
      } catch (e) { showFeedback(apiKeyFeedback, e?.message || "保存失败", true); }
    }
  }

  provListEl?.addEventListener("click", (e) => {
    const row = e.target.closest(".conn-row[data-provider]");
    if (!row) return;
    selectedProviderId = row.dataset.provider;
    renderProviderList();
    renderProviderDetail({ animate: true });
  });
  provListEl?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const row = e.target.closest(".conn-row[data-provider]");
    if (!row) return;
    e.preventDefault();
    row.click();
  });
  provDetailEl?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    void providerAction(btn.dataset.act);
  });
  provDetailEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.id === "prov-key-input") {
      e.preventDefault();
      void providerAction("save");
    }
  });
  async function refreshProviderModels({ forceRefresh = false } = {}) {
    const requestId = ++modelCatalogRequestId;
    const provider = providerSelect?.value || "auto";
    const isOfficial = provider !== "auto" && provider !== "custom";
    const supportsCatalog = isOfficial
      && cachedProviders?.[provider]?.modelCatalogSupported !== false;
    if (refreshModelsBtn) {
      refreshModelsBtn.style.display = supportsCatalog ? "" : "none";
      refreshModelsBtn.disabled = false;
    }
    if (modelCatalogStatusRow) modelCatalogStatusRow.style.display = isOfficial ? "" : "none";
    if (!isOfficial) return;
    if (!supportsCatalog) {
      if (modelCatalogStatus) {
        modelCatalogStatus.textContent = t("dynamic.modelCatalogUnsupported");
        modelCatalogStatus.className = "settings-feedback";
      }
      return;
    }

    if (refreshModelsBtn) refreshModelsBtn.disabled = true;
    if (modelCatalogStatus) {
      modelCatalogStatus.className = "settings-feedback";
      modelCatalogStatus.textContent = t("dynamic.modelCatalogLoading");
    }

    try {
      const body = { provider, forceRefresh };
      const apiKey = llmKeyInput?.value?.trim();
      if (apiKey) body.apiKey = apiKey;
      const res = await fetch(`${API}/settings/models`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || t("dynamic.modelCatalogLoadFailed"));
      if (requestId !== modelCatalogRequestId || providerSelect?.value !== provider) return;

      const providerCfg = cachedProviders?.[provider] || {};
      const isCustomDraft = modelSelect?.value === CUSTOM_MODEL_VALUE;
      const current = isCustomDraft
        ? officialCustomModelInput?.value?.trim()
        : modelSelect?.value;
      const selectedModel = current || providerCfg.model || providerCfg.defaultModel;
      populateModelSelect(data.models, selectedModel);
      if (isCustomDraft && !current) {
        modelSelect.value = CUSTOM_MODEL_VALUE;
        if (officialCustomModelInput) officialCustomModelInput.value = "";
        syncOfficialCustomModelRow();
      }
      if (cachedProviders?.[provider]) {
        cachedProviders[provider] = {
          ...cachedProviders[provider],
          models: data.models,
          catalogSource: data.source,
          catalogFetchedAt: data.fetchedAt,
        };
      }
      if (modelCatalogStatus) {
        const count = Array.isArray(data.models) ? data.models.length : 0;
        const sourceText = data.source === "dynamic"
          ? t("dynamic.modelsFromProvider", { count })
          : data.source === "cache"
            ? t("dynamic.modelsFromCache", { count })
            : data.source === "stale-cache"
              ? t("dynamic.modelsFromStaleCache", { count })
              : data.source === "requires-key"
                ? t("dynamic.modelCatalogRequiresKey", { count })
                : data.source === "unsupported"
                  ? t("dynamic.modelCatalogUnsupported")
              : t("dynamic.modelsFromFallback", { count });
        modelCatalogStatus.textContent = data.warning ? `${sourceText} · ${data.warning}` : sourceText;
        modelCatalogStatus.className = `settings-feedback${data.warning ? " error" : ""}`;
      }
    } catch (err) {
      if (requestId !== modelCatalogRequestId) return;
      if (modelCatalogStatus) {
        modelCatalogStatus.textContent = err.message || t("dynamic.modelCatalogLoadFailed");
        modelCatalogStatus.className = "settings-feedback error";
      }
    } finally {
      if (requestId === modelCatalogRequestId && refreshModelsBtn) refreshModelsBtn.disabled = false;
    }
  }

  function setLlmKeyVisible(visible) {
    llmKeyVisible = Boolean(visible);
    updateSecretVisibility(llmKeyInput, llmKeyToggle, llmKeyVisible);
  }

  function getProviderConfigForUI(provider, llm = cachedLlm) {
    const summary = cachedProviders?.[provider] || {};
    if (llm && provider === llm.provider) {
      return {
        ...summary,
        ...llm,
        apiKey: llm.apiKey ?? summary.apiKey ?? "",
      };
    }
    return summary;
  }

  const THINKING_SLIDER_LEVELS = [
    { id: "low", name: "低", sub: "快速响应 · 省额度", avatar: "low.webp", warning: "更省使用额度", tone: "calm" },
    { id: "medium", name: "中", sub: "默认平衡", avatar: "medium.webp", warning: "平衡速度与质量", tone: "calm" },
    { id: "high", name: "高", sub: "深度思考", avatar: "high.webp", warning: "更快消耗使用额度", tone: "warn" },
    { id: "ultra", name: "Ultra", sub: "最强推理", avatar: "ultra.webp", warning: "Ultra · 更慢更贵", tone: "ultra" },
  ];
  let thinkingSliderIndex = 1;
  let thinkingSliderT = 1 / 3;

  function thinkingSliderPosToCss(t) {
    return `calc(15px + (100% - 30px) * ${Math.max(0, Math.min(1, t)).toFixed(5)})`;
  }

  function setThinkingSlider(level, { continuousT = null, dragging = false } = {}) {
    const found = THINKING_SLIDER_LEVELS.findIndex(item => item.id === String(level || "").toLowerCase());
    const idx = found < 0 ? 1 : found;
    thinkingSliderIndex = idx;
    const t = continuousT == null
      ? idx / (THINKING_SLIDER_LEVELS.length - 1)
      : Math.max(0, Math.min(1, continuousT));
    thinkingSliderT = t;
    const item = THINKING_SLIDER_LEVELS[idx];
    const posCss = thinkingSliderPosToCss(t);

    if (thinkingFill) thinkingFill.style.width = posCss;
    if (thinkingKnob) thinkingKnob.style.left = posCss;
    if (thinkingRail) {
      thinkingRail.setAttribute("aria-valuenow", String(idx));
      thinkingRail.setAttribute("aria-valuetext", `${item.name} · ${item.sub}`);
      thinkingRail.classList.toggle("dragging", dragging);
    }
    if (thinkingAvatar) {
      const src = `/src/ui/brain-ui/assets/thinking/${item.avatar}`;
      if (thinkingAvatar.getAttribute("src") !== src) thinkingAvatar.setAttribute("src", src);
      thinkingAvatar.alt = `${item.name} · ${item.sub}`;
    }
    if (thinkingName) thinkingName.textContent = item.name;
    if (thinkingSub) thinkingSub.textContent = item.sub;
    if (thinkingWarning) {
      thinkingWarning.textContent = item.warning;
      thinkingWarning.dataset.tone = item.tone;
    }
    const card = document.getElementById("thinking-slider-card");
    if (card) {
      card.classList.toggle("ultra", item.id === "ultra");
      card.classList.toggle("dragging", dragging);
    }
    document.querySelectorAll("#thinking-rail .thinking-dot").forEach((dot, i) => {
      dot.style.left = thinkingSliderPosToCss(i / (THINKING_SLIDER_LEVELS.length - 1));
      dot.classList.toggle("passed", i <= idx);
    });
  }

  function syncThinkingApiFormatUI() {
    const usesServerDefaults = cachedLlm?.apiFormat === "chat-completions";
    const customDefaults = cachedLlm?.provider === "custom" && cachedLlm?.reasoningControl !== "effort";
    const disabled = usesServerDefaults || customDefaults;
    if (thinkingToggle) thinkingToggle.disabled = disabled;
    if (thinkingRail) {
      thinkingRail.setAttribute("aria-disabled", disabled ? "true" : "false");
      thinkingRail.tabIndex = disabled ? -1 : 0;
    }
    const thinkingCard = document.getElementById("thinking-slider-card");
    if (thinkingCard) thinkingCard.classList.toggle("disabled", disabled);
    if (thinkingHint) thinkingHint.textContent = t(usesServerDefaults
      ? "settings.chatThinkingHint"
      : customDefaults ? "settings.customThinkingDefaultHint"
        : cachedLlm?.provider === "custom" ? "settings.customThinkingEffortHint" : "settings.thinkingHint");
  }

  function syncCustomReasoningControlUI() {
    if (customReasoningSelect) customReasoningSelect.disabled = apiFormatSelect?.value !== "responses";
  }

  function applyCustomProviderUI(providerOrLlm) {
    const provider = typeof providerOrLlm === "string"
      ? providerOrLlm
      : (providerOrLlm?.provider || "auto");
    const providerCfg = getProviderConfigForUI(provider, typeof providerOrLlm === "object" ? providerOrLlm : cachedLlm);
    if (apiFormatSelect) apiFormatSelect.value = providerCfg.apiFormat || "responses";
    if (customReasoningSelect) customReasoningSelect.value = providerCfg.reasoningControl || "omit";
    syncCustomReasoningControlUI();
    const customSection = document.getElementById("settings-custom-llm-section");
    const modelRow = document.getElementById("settings-model-row");
    const officialCustomModelRow = document.getElementById("settings-official-custom-model-row");
    if (provider === "auto") {
      if (customSection) customSection.style.display = "none";
      if (modelRow) modelRow.style.display = "none";
      if (officialCustomModelRow) officialCustomModelRow.style.display = "none";
      if (llmKeyInput) llmKeyInput.value = "";
      setLlmKeyVisible(false);
      return;
    }
    if (provider === "custom") {
      if (customSection) customSection.style.display = "";
      if (modelRow) modelRow.style.display = "none";
      if (officialCustomModelRow) officialCustomModelRow.style.display = "none";
      const baseUrlEl = document.getElementById("settings-custom-baseurl");
      const modelEl = document.getElementById("settings-custom-model");
      if (baseUrlEl) baseUrlEl.value = providerCfg.baseURL || "";
      if (modelEl) modelEl.value = providerCfg.model || "";
    } else {
      if (customSection) customSection.style.display = "none";
      if (modelRow) modelRow.style.display = "";
      if (cachedProviders?.[provider]) {
        populateModelSelect(
          cachedProviders[provider].models,
          providerCfg.model || cachedProviders[provider].defaultModel,
        );
      }
    }
    if (llmKeyInput) llmKeyInput.value = providerCfg.apiKey || "";
    setLlmKeyVisible(false);
  }

  async function loadSettings() {
    try {
      const data = await fetch(`${API}/settings`).then(r => r.json());
      const { llm, minimax, providers } = data;
      if (providers) cachedProviders = providers;
      cachedLlm = llm;
      cachedMinimax = minimax || { configured: false };
      if (agentNameInput) agentNameInput.value = data.agent_name || getAgentName() || defaultAgentName;
      refreshConfigSummary({ llm, minimax });
      renderProviderList();
      renderProviderDetail();
      populateProviderSelect(providers, llm.provider || "auto");
      if (providerSelect && llm.provider) providerSelect.value = llm.provider;
      applyCustomProviderUI(llm);
      void refreshProviderModels();
      if (typeof llm.temperature === "number" && tempSlider) {
        tempSlider.value = String(llm.temperature);
        if (tempVal) tempVal.textContent = llm.temperature.toFixed(2);
      }
      setThinkingSlider(llm.thinkingLevel || "medium");
      if (thinkingToggle) thinkingToggle.checked = llm.thinking === true;
      syncThinkingApiFormatUI();
      const contextWindow = llm.contextWindow || {};
      const chatMessageLimit = Number(contextWindow.chatMessageLimit) || 20;
      const toolCallLimit = Number.isInteger(Number(contextWindow.toolCallLimit))
        ? Number(contextWindow.toolCallLimit)
        : 5;
      if (chatContextSlider) chatContextSlider.value = String(chatMessageLimit);
      if (toolContextSlider) toolContextSlider.value = String(toolCallLimit);
      syncContextWindowControls();
      // 融合版：人格 / 浏览器模式 / 内置能力状态
      if (personaSelect && data.persona?.active) personaSelect.value = data.persona.active;
      if (browserModeSelect && data.browser?.mode) browserModeSelect.value = data.browser.mode;
      if (localModelsToggle) localModelsToggle.checked = data.localModels?.enabled === true;
      renderBuiltinCapabilities(data);
    } catch {}
  }

  // 内置能力状态：卡片式展示，避免一大段文字挤在一起。
  function renderBuiltinCapabilities(data = {}) {
    if (!builtinCapList) return;
    const persona = data.persona?.active === 'jarvis' ? '贾维斯' : 'Ella';
    const browserMode = data.browser?.mode || 'auto';
    const cards = [
      { icon: '👤', name: '当前人格', desc: persona },
      { icon: '🌐', name: '浏览器控制', desc: `${browserMode} · 内置 BrowserSkill + 系统浏览器 + Playwright 可切换` },
      { icon: '🖥', name: '键鼠控制电脑', desc: 'computer_control · 截图/点击/输入/按键/滚动/拖拽，已内置可直接调用' },
      { icon: '💬', name: '独立对话窗', desc: 'jarvis_chat · 普通轻量对话窗口，与主界面共享上下文' },
      { icon: '📁', name: '工作空间', desc: '左栏切换器新建/切换/删除任务空间，独立上下文与目录' },
      { icon: '🔑', name: '密钥管理', desc: '密钥仅保存在本机，请在设置中自行填入' },
      { icon: '🏠', name: '米家智能家居', desc: '已内置，切到「米家智能家居」tab 扫码登录即可' },
    ];
    builtinCapList.className = 'builtin-cap-grid';
    builtinCapList.style.cssText = '';
    builtinCapList.innerHTML = cards.map(c =>
      `<div class="builtin-cap"><span class="builtin-cap-icon">${c.icon}</span><div><b>${c.name}</b><small>${c.desc}</small></div></div>`
    ).join('');
  }

  // 融合版：人格切换（与左栏粒子云的 Ella/贾维斯 按钮共用 /settings/persona）
  personaSelect?.addEventListener("change", async () => {
    if (!personaFeedback) return;
    const value = personaSelect.value;
    personaFeedback.textContent = "正在切换…";
    try {
      const res = await fetch(`${API}/settings/persona`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ persona: value }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "切换失败");
      personaFeedback.textContent = `已切换为 ${data.persona?.label || value}`;
      personaFeedback.style.color = "var(--ok, #4caf50)";
      const pName = data.persona?.name || (value === "jarvis" ? "贾维斯" : "Ella");
      window.dispatchEvent(new CustomEvent("ella:agent-name", { detail: { name: pName } }));
      // 同步左栏粒子云卡片的 Ella/贾维斯 按钮
      window.dispatchEvent(new CustomEvent("ella:persona-changed", { detail: { persona: value } }));
    } catch (err) {
      personaFeedback.textContent = err?.message || "切换失败";
      personaFeedback.style.color = "var(--err, #e55)";
    }
  });

  // 融合版：浏览器控制模式切换（auto/system/embedded）
  browserModeSelect?.addEventListener("change", async () => {
    if (!browserModeFeedback) return;
    const mode = browserModeSelect.value;
    browserModeFeedback.textContent = "正在切换…";
    try {
      const res = await fetch(`${API}/settings/browser-mode`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "切换失败");
      browserModeFeedback.textContent = "已生效";
      browserModeFeedback.style.color = "var(--ok, #4caf50)";
    } catch (err) {
      browserModeFeedback.textContent = err?.message || "切换失败";
      browserModeFeedback.style.color = "var(--err, #e55)";
    }
  });

  // 本地模型（Ollama）开关：默认关；开启时才允许启动阶段探测/拉起本机 Ollama
  localModelsToggle?.addEventListener("change", async () => {
    const enabled = localModelsToggle.checked;
    if (localModelsFeedback) {
      localModelsFeedback.textContent = enabled ? "正在开启并扫描本机 Ollama…" : "正在关闭…";
      localModelsFeedback.style.color = "";
    }
    localModelsToggle.disabled = true;
    try {
      const res = await fetch(`${API}/settings/local-models`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || "保存失败");
      localModelsToggle.checked = data.localModels?.enabled === true;
      if (localModelsFeedback) {
        localModelsFeedback.style.color = "var(--ok, #4caf50)";
        localModelsFeedback.textContent = data.localModels?.enabled
          ? (data.localModels?.ollamaInstalled
              ? "已开启，已扫描本机 Ollama；本地模型可在「模型与 API Key」的自定义端点中使用"
              : "已开启，但本机未检测到 Ollama（未安装不影响云端模型使用）")
          : "已关闭，不再探测本机 Ollama";
      }
    } catch (err) {
      localModelsToggle.checked = !enabled;
      if (localModelsFeedback) {
        localModelsFeedback.style.color = "var(--err, #e55)";
        localModelsFeedback.textContent = err?.message || "保存失败";
      }
    } finally {
      localModelsToggle.disabled = false;
    }
  });

  const SOCIAL_FIELD_MAP = {
    "social-discord-token":  "DISCORD_BOT_TOKEN",
    "social-feishu-appid":   "FEISHU_APP_ID",
    "social-feishu-secret":  "FEISHU_APP_SECRET",
    "social-feishu-token":   "FEISHU_VERIFICATION_TOKEN",
    "social-wechat-appid":   "WECHAT_OFFICIAL_APP_ID",
    "social-wechat-secret":  "WECHAT_OFFICIAL_APP_SECRET",
    "social-wechat-token":   "WECHAT_OFFICIAL_TOKEN",
    "social-wecom-botkey":   "WECOM_BOT_KEY",
    "social-wecom-token":    "WECOM_INCOMING_TOKEN",
  };

  const SOCIAL_PLATFORM_STATUS = {
    "social-status-discord": ["DISCORD_BOT_TOKEN"],
    "social-status-feishu":  ["FEISHU_APP_ID", "FEISHU_APP_SECRET", "FEISHU_VERIFICATION_TOKEN"],
    "social-status-wechat":  ["WECHAT_OFFICIAL_APP_ID", "WECHAT_OFFICIAL_APP_SECRET", "WECHAT_OFFICIAL_TOKEN"],
    "social-status-wecom":   ["WECOM_BOT_KEY", "WECOM_INCOMING_TOKEN"],
  };

  async function loadSocialSettings() {
    try {
      const { social } = await fetch(`${API}/settings/social`).then(r => r.json());
      for (const [statusId, keys] of Object.entries(SOCIAL_PLATFORM_STATUS)) {
        const el = document.getElementById(statusId);
        if (!el) continue;
        const configuredCount = keys.filter(k => social[k]?.configured).length;
        if (configuredCount === keys.length) {
          el.textContent = t("dynamic.configuredDot");
          el.className = "settings-platform-status ok";
        } else if (configuredCount > 0) {
          el.textContent = t("format.partialConfig", { configured: configuredCount, total: keys.length });
          el.className = "settings-platform-status miss";
        } else {
          el.textContent = t("dynamic.notConfiguredDot");
          el.className = "settings-platform-status miss";
        }
      }
    } catch {}
  }

  const permissionModeSelect = document.getElementById("security-permission-mode");
  const permissionBtn = document.getElementById("permission-btn");
  const permissionMenu = document.getElementById("permission-menu");
  const permissionLabel = document.getElementById("permission-label");
  const PERMISSION_LABELS = { full: "完全访问", default: "默认权限", plan: "只读规划" };
  function syncPermissionModeUI(mode) {
    const safe = PERMISSION_LABELS[mode] ? mode : "full";
    if (permissionBtn) {
      permissionBtn.dataset.mode = safe;
      permissionBtn.setAttribute("aria-label", `Agent 权限：${PERMISSION_LABELS[safe]}`);
    }
    if (permissionLabel) permissionLabel.textContent = PERMISSION_LABELS[safe];
    if (permissionModeSelect) permissionModeSelect.value = safe;
    document.querySelectorAll("#permission-menu button[data-perm]").forEach(b => {
      b.classList.toggle("active", b.dataset.perm === safe);
    });
  }
  const fileSandboxToggle = document.getElementById("security-file-sandbox");
  const execSandboxToggle = document.getElementById("security-exec-sandbox");
  const lanAccessToggle   = document.getElementById("security-lan-access");
  const lanAccessToken    = document.getElementById("security-lan-token");
  const copyLanTokenBtn   = document.getElementById("security-copy-lan-token");
  const lanAddressSelect  = document.getElementById("security-lan-address");
  const lanAccessUrl      = document.getElementById("security-lan-url");
  const copyLanUrlBtn     = document.getElementById("security-copy-lan-url");
  const lanSharePanel     = document.getElementById("security-lan-share");
  const lanAccessQr       = document.getElementById("security-lan-access-qr");
  const lanCertificateQr  = document.getElementById("security-lan-cert-qr");
  const lanCertificateLink = document.getElementById("security-lan-cert-link");
  const lanAccessHint     = document.getElementById("security-lan-hint");
  const restartSecurityBtn = document.getElementById("settings-restart-security");
  const securityFeedback  = document.getElementById("settings-security-feedback");

  const mcpServersJson = document.getElementById("mcp-servers-json");
  const mcpStatus = document.getElementById("mcp-status");
  const saveMcpBtn = document.getElementById("settings-save-mcp");
  const mcpFeedback = document.getElementById("settings-mcp-feedback");
  const mcpCards = document.getElementById("mcp-cards");
  const mcpDetail = document.getElementById("mcp-detail");
  const mcpAddBtn = document.getElementById("mcp-add-btn");
  const mcpTemplateMenu = document.getElementById("mcp-template-menu");
  const mcpSearch = document.getElementById("mcp-search");
  const mcpDirtyEl = document.getElementById("mcp-dirty");

  // 预置模板（添加后可在详情里改参数）。模板是唯一来源，添加菜单由它生成。
  const MCP_TEMPLATES = {
    custom:     { name: "自定义 Server", command: "node", args: ["/absolute/path/server.js"] },
    computer:   { name: "键鼠控制电脑", command: "npx", args: ["-y", "@mcp-server/computer-use"] },
    filesystem: { name: "Filesystem 文件系统", command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/workspace"] },
    sequential: { name: "Sequential Thinking", command: "npx", args: ["-y", "@modelcontextprotocol/server-sequential-thinking"] },
    fetch:      { name: "Fetch 网页抓取", command: "npx", args: ["-y", "@modelcontextprotocol/server-fetch"] },
    mihome:     { name: "米家智能家居桥接", command: "npx", args: ["-y", "mihome-mcp"] },
  };
  const MCP_ICONS = { computer: "🖥", filesystem: "📁", sequential: "🧠", fetch: "🌐", mihome: "🏠", custom: "⚙" };
  const MCP_BUILTIN_KEY = "__builtin__";

  // 草稿是唯一数据源：列表、详情、JSON 文本框都从它渲染；
  // 改动先落在草稿，点「应用配置并连接」才真正提交。
  let mcpDraft = [];
  let mcpStatusById = {};
  let mcpBuiltIn = null;
  let mcpSelectedId = null;
  let mcpFilter = "";
  let mcpDirty = false;

  function setMcpDirty(dirty) {
    mcpDirty = dirty;
    if (mcpDirtyEl) mcpDirtyEl.hidden = !dirty;
  }

  // 后端返回的 envKeys 只是密钥引用，表单与提交都不需要，丢掉避免把旧引用带回去。
  function toDraftServers(list) {
    return (Array.isArray(list) ? list : []).map(({ envKeys, ...server }) => server);
  }

  // 环境变量在草稿里按「行」编辑（允许暂时重名/空名），提交与写 JSON 时才收敛成对象。
  function envPairs(server) {
    if (!Array.isArray(server.__env)) server.__env = Object.entries(server.env || {});
    return server.__env;
  }

  function serializeServer(server) {
    const { __env, ...rest } = server;
    const env = {};
    for (const [name, value] of envPairs(server)) {
      const key = String(name || "").trim();
      if (key) env[key] = String(value ?? "");
    }
    return { ...rest, env };
  }

  function syncMcpJson() {
    if (mcpServersJson) mcpServersJson.value = JSON.stringify(mcpDraft.map(serializeServer), null, 2);
  }

  function applyMcpStatus(status = {}) {
    mcpStatusById = {};
    const servers = Array.isArray(status.servers) ? status.servers : [];
    for (const s of servers) mcpStatusById[s.id || s.name] = s;
    mcpBuiltIn = status.builtInChrome || servers.find(s => s.builtIn) || null;
  }

  function mcpStatusOf(server, builtIn = false) {
    const st = mcpStatusById[server.id] || {};
    const tools = st.toolCount != null ? `${st.loadedToolCount || 0}/${st.toolCount} 工具` : "";
    if (!builtIn && server.enabled === false) return { cls: "none", label: "已关闭", tools, error: "" };
    const raw = st.status || "disconnected";
    if (raw === "connected") return { cls: "ok", label: "已连接", tools, error: st.error || "" };
    if (raw === "external") return { cls: "ok", label: "外部接管", tools, error: st.error || "" };
    if (raw === "idle") return { cls: "none", label: "按需启动", tools, error: st.error || "" };
    if (raw === "disabled") return { cls: "none", label: "已关闭", tools, error: st.error || "" };
    return { cls: "err", label: st.error ? "连接失败" : "未连接", tools, error: st.error || "" };
  }

  function mcpIcon(server) {
    const tplKey = server.id && MCP_TEMPLATES[server.id] ? server.id : "custom";
    return MCP_ICONS[tplKey] || "⚙";
  }

  function mcpRowHtml(server, { builtIn = false } = {}) {
    const key = builtIn ? MCP_BUILTIN_KEY : server.id;
    const enabled = builtIn ? true : server.enabled !== false;
    const st = mcpStatusOf(server, builtIn);
    const sub = [builtIn ? "内置" : (server.transport || "stdio"), st.tools].filter(Boolean).join(" · ");
    const name = server.name || server.id || "未命名 Server";
    return `<div class="conn-row${key === mcpSelectedId ? " is-selected" : ""}${enabled ? "" : " is-off"}" data-mcp-id="${escapeHtml(key)}" role="option" tabindex="0" aria-selected="${key === mcpSelectedId}" title="${escapeHtml(name)} · ${escapeHtml(st.label)}">
      <span class="conn-icon">${builtIn ? "🧭" : mcpIcon(server)}</span>
      <span class="conn-row-main">
        <span class="conn-row-name">${escapeHtml(name)}</span>
        <span class="conn-row-sub">${escapeHtml(sub)}</span>
      </span>
      ${builtIn
        ? '<span class="conn-badge is-none">内置</span>'
        : `<button class="conn-switch${enabled ? " on" : ""}" data-act="toggle" type="button" role="switch" aria-checked="${enabled}" aria-label="启用 ${escapeHtml(name)}"></button>`}
      <span class="conn-dot is-${st.cls}"></span>
    </div>`;
  }

  function renderMcpList() {
    if (!mcpCards) return;
    const keyword = mcpFilter.trim().toLowerCase();
    const matches = (...values) => !keyword || values.some(v => String(v || "").toLowerCase().includes(keyword));
    const rows = mcpDraft.filter(s => matches(s.name, s.id, s.command));
    const parts = [];
    if (rows.length) {
      parts.push(`<div class="conn-list-group">已配置 · ${rows.length}</div>`);
      parts.push(...rows.map(s => mcpRowHtml(s)));
    }
    if (mcpBuiltIn && matches(mcpBuiltIn.name, mcpBuiltIn.id)) {
      parts.push('<div class="conn-list-group">内置</div>');
      parts.push(mcpRowHtml(mcpBuiltIn, { builtIn: true }));
    }
    mcpCards.innerHTML = parts.length
      ? parts.join("")
      : `<div class="conn-empty">${mcpDraft.length ? "没有匹配的 Server" : "还没有 MCP Server，点右上角「＋ 添加」从模板开始。"}</div>`;
  }

  function envRowHtml(index, name = "", value = "") {
    return `<div class="env-row" data-env-index="${index}">
      <input class="d-input" data-env="name" type="text" spellcheck="false" placeholder="变量名" value="${escapeHtml(name)}">
      <input class="d-input" data-env="value" type="text" spellcheck="false" placeholder="值（已保存显示 [configured]）" value="${escapeHtml(value)}">
      <button class="env-del" data-act="env-del" type="button" aria-label="删除变量" title="删除变量">✕</button>
    </div>`;
  }

  function renderMcpDetail({ animate = false } = {}) {
    if (!mcpDetail) return;
    if (mcpSelectedId === MCP_BUILTIN_KEY && mcpBuiltIn) {
      const st = mcpStatusOf(mcpBuiltIn, true);
      mcpDetail.innerHTML = `
        <div class="d-head">
          <span class="conn-icon lg">🧭</span>
          <div class="d-title">
            <div class="d-name">${escapeHtml(mcpBuiltIn.name || "内置 Server")}</div>
            <div class="d-sub">${escapeHtml(mcpBuiltIn.id || "")} · 内置</div>
          </div>
          <span class="conn-badge is-${st.cls}">${escapeHtml(st.label)}</span>
        </div>
        ${st.error ? `<p class="d-error">${escapeHtml(st.error)}</p>` : ""}
        <p class="d-note">这是随应用内置的 Server，由程序自动管理，不需要在这里配置或删除。</p>
        ${st.tools ? `<p class="d-note">${escapeHtml(st.tools)}</p>` : ""}`;
      if (animate) restartEnter(mcpDetail);
      return;
    }
    const server = mcpDraft.find(s => s.id === mcpSelectedId);
    if (!server) {
      mcpDetail.innerHTML = '<div class="conn-empty">左侧选择一个 Server</div>';
      return;
    }
    const st = mcpStatusOf(server);
    const envRows = envPairs(server);
    mcpDetail.innerHTML = `
      <div class="d-head">
        <span class="conn-icon lg">${mcpIcon(server)}</span>
        <div class="d-title">
          <div class="d-name">${escapeHtml(server.name || server.id)}</div>
          <div class="d-sub">${escapeHtml(server.id)} · ${escapeHtml(server.transport || "stdio")}${st.tools ? " · " + escapeHtml(st.tools) : ""}</div>
        </div>
        <span class="conn-badge is-${st.cls}">${escapeHtml(st.label)}</span>
      </div>
      ${st.error ? `<p class="d-error">${escapeHtml(st.error)}</p>` : ""}
      <div class="d-grid">
        <label class="d-label" for="mcp-f-name">名称</label>
        <input class="d-input" id="mcp-f-name" data-field="name" type="text" value="${escapeHtml(server.name || "")}">
        <label class="d-label" for="mcp-f-command">命令</label>
        <input class="d-input" id="mcp-f-command" data-field="command" type="text" spellcheck="false" value="${escapeHtml(server.command || "")}">
        <label class="d-label align-start" for="mcp-f-args">参数</label>
        <textarea class="d-textarea" id="mcp-f-args" data-field="args" rows="3" spellcheck="false" placeholder="每行一个参数">${escapeHtml((server.args || []).join("\n"))}</textarea>
        <label class="d-label" for="mcp-f-cwd">工作目录</label>
        <input class="d-input" id="mcp-f-cwd" data-field="cwd" type="text" spellcheck="false" value="${escapeHtml(server.cwd || "")}" placeholder="留空用默认">
        <label class="d-label" for="mcp-f-timeout">超时 (ms)</label>
        <input class="d-input" id="mcp-f-timeout" data-field="timeoutMs" type="number" min="1000" max="300000" step="1000" value="${escapeHtml(server.timeoutMs ?? 60000)}">
        <label class="d-label align-start" for="mcp-f-tools">允许的工具</label>
        <textarea class="d-textarea" id="mcp-f-tools" data-field="allowedTools" rows="2" spellcheck="false" placeholder="留空 = 允许全部工具">${escapeHtml((server.allowedTools || []).join("\n"))}</textarea>
        <span class="d-label align-start">环境变量</span>
        <div class="env-rows">
          ${envRows.map(([name, value], i) => envRowHtml(i, name, value)).join("")}
          <button class="d-btn ghost" data-act="env-add" type="button">＋ 添加变量</button>
        </div>
        <span class="d-label">选项</span>
        <label class="d-check"><input type="checkbox" data-field="allowAutonomousReadOnly" ${server.allowAutonomousReadOnly ? "checked" : ""}>允许 Agent 自主调用只读工具</label>
      </div>
      <div class="d-actions">
        <button class="d-btn danger" data-act="del" type="button">删除这个 Server</button>
      </div>
      <p class="d-note">改动先暂存在这里，点下方「应用配置并连接」后才会写入并重连。</p>`;
    if (animate) restartEnter(mcpDetail);
  }

  function setMcpDraft(servers, { dirty = false } = {}) {
    mcpDraft = toDraftServers(servers);
    const stillThere = mcpDraft.some(s => s.id === mcpSelectedId);
    if (!stillThere && mcpSelectedId !== MCP_BUILTIN_KEY) {
      mcpSelectedId = mcpDraft[0]?.id || (mcpBuiltIn ? MCP_BUILTIN_KEY : null);
    }
    syncMcpJson();
    setMcpDirty(dirty);
    renderMcpList();
    renderMcpDetail();
  }

  function currentMcpServer() {
    return mcpDraft.find(s => s.id === mcpSelectedId) || null;
  }

  function applyMcpField(target) {
    const server = currentMcpServer();
    const field = target.dataset.field;
    if (!server || !field) return;
    if (field === "args" || field === "allowedTools") {
      server[field] = target.value.split("\n").map(v => v.trim()).filter(Boolean);
    } else if (field === "timeoutMs") {
      const raw = target.value.trim();
      const n = Number(raw);
      // 留空时回到默认 60s，避免把 0 交给后端（后端要求 1000–300000）
      server.timeoutMs = raw && Number.isFinite(n) ? Math.round(n) : 60000;
    } else if (field === "allowAutonomousReadOnly") {
      server.allowAutonomousReadOnly = target.checked;
    } else {
      server[field] = target.value;
    }
    syncMcpJson();
    setMcpDirty(true);
    renderMcpList(); // 列表摘要跟着变；详情不重绘，避免打断输入
  }

  function applyEnvInput(target) {
    const server = currentMcpServer();
    const row = target.closest(".env-row");
    if (!server || !row) return;
    const index = Number(row.dataset.envIndex);
    const pairs = envPairs(server);
    const current = pairs[index];
    if (!current) return;
    pairs[index] = target.dataset.env === "name"
      ? [target.value, current[1]]
      : [current[0], target.value];
    syncMcpJson();
    setMcpDirty(true);
  }

  function toggleMcpEnabled(id) {
    const server = mcpDraft.find(s => s.id === id);
    if (!server) return;
    server.enabled = server.enabled === false;
    syncMcpJson();
    setMcpDirty(true);
    renderMcpList();
    renderMcpDetail();
  }

  function uniqueMcpId(base) {
    const taken = new Set(mcpDraft.map(s => s.id));
    if (!taken.has(base)) return base;
    for (let i = 2; i < 100; i += 1) {
      if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
    }
    return `${base}-${Date.now()}`;
  }

  function addMcpFromTemplate(key) {
    const tpl = MCP_TEMPLATES[key] || MCP_TEMPLATES.custom;
    const id = uniqueMcpId(key === "custom" ? `custom-${Date.now()}` : key);
    mcpDraft.push({
      id,
      name: tpl.name,
      enabled: true,
      transport: "stdio",
      command: tpl.command,
      args: [...tpl.args],
      cwd: "",
      env: {},
      allowedTools: [],
      allowAutonomousReadOnly: false,
      timeoutMs: 60000,
    });
    mcpSelectedId = id;
    syncMcpJson();
    setMcpDirty(true);
    renderMcpList();
    renderMcpDetail({ animate: true });
    showFeedback(mcpFeedback, "已添加，点「应用配置并连接」后生效");
  }

  function renderMcpTemplateMenu() {
    if (!mcpTemplateMenu) return;
    mcpTemplateMenu.innerHTML = Object.entries(MCP_TEMPLATES).map(([key, tpl]) =>
      `<button type="button" data-template="${escapeHtml(key)}"><b>${escapeHtml(tpl.name)}</b><small>${escapeHtml([tpl.command, ...tpl.args].join(" "))}</small></button>`
    ).join("");
  }

  function closeMcpTemplateMenu() {
    if (!mcpTemplateMenu || mcpTemplateMenu.hidden) return;
    mcpTemplateMenu.hidden = true;
    mcpAddBtn?.setAttribute("aria-expanded", "false");
  }

  // ── 事件 ────────────────────────────────────────────────────────────────
  mcpCards?.addEventListener("click", (e) => {
    const row = e.target.closest(".conn-row[data-mcp-id]");
    if (!row) return;
    const key = row.dataset.mcpId;
    if (e.target.closest('button[data-act="toggle"]')) {
      toggleMcpEnabled(key);
      return;
    }
    mcpSelectedId = key;
    renderMcpList();
    renderMcpDetail({ animate: true });
  });
  mcpCards?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (e.target.closest("button")) return;
    const row = e.target.closest(".conn-row[data-mcp-id]");
    if (!row) return;
    e.preventDefault();
    row.click();
  });

  mcpDetail?.addEventListener("input", (e) => {
    if (e.target.dataset.field) applyMcpField(e.target);
    else if (e.target.dataset.env) applyEnvInput(e.target);
  });
  mcpDetail?.addEventListener("change", (e) => {
    if (e.target.dataset.field) applyMcpField(e.target);
  });
  mcpDetail?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const server = currentMcpServer();
    if (!server) return;
    const act = btn.dataset.act;
    if (act === "del") {
      const index = mcpDraft.findIndex(s => s.id === server.id);
      mcpDraft.splice(index, 1);
      mcpSelectedId = mcpDraft[index]?.id || mcpDraft[index - 1]?.id || (mcpBuiltIn ? MCP_BUILTIN_KEY : null);
      syncMcpJson();
      setMcpDirty(true);
      renderMcpList();
      renderMcpDetail({ animate: true });
      showFeedback(mcpFeedback, "已从草稿移除，点「应用配置并连接」后生效");
    } else if (act === "env-add") {
      envPairs(server).push(["", ""]);
      setMcpDirty(true);
      renderMcpDetail();
    } else if (act === "env-del") {
      const row = btn.closest(".env-row");
      const index = Number(row?.dataset.envIndex);
      if (Number.isInteger(index)) envPairs(server).splice(index, 1);
      syncMcpJson();
      setMcpDirty(true);
      renderMcpDetail();
    }
  });

  mcpAddBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!mcpTemplateMenu) return;
    const next = mcpTemplateMenu.hidden;
    mcpTemplateMenu.hidden = !next;
    mcpAddBtn.setAttribute("aria-expanded", String(next));
  });
  mcpTemplateMenu?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-template]");
    if (!btn) return;
    closeMcpTemplateMenu();
    addMcpFromTemplate(btn.dataset.template);
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".conn-add")) closeMcpTemplateMenu();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeMcpTemplateMenu();
  });

  mcpSearch?.addEventListener("input", () => {
    mcpFilter = mcpSearch.value || "";
    renderMcpList();
  });

  // JSON 文本框是草稿的另一种编辑方式：解析成功就回填草稿，失败只提示、不清空。
  mcpServersJson?.addEventListener("input", () => {
    try {
      const parsed = JSON.parse(mcpServersJson.value || "[]");
      if (!Array.isArray(parsed)) throw new Error(t("dynamic.mcpJsonTopLevel"));
      mcpDraft = toDraftServers(parsed);
      if (!mcpDraft.some(s => s.id === mcpSelectedId) && mcpSelectedId !== MCP_BUILTIN_KEY) {
        mcpSelectedId = mcpDraft[0]?.id || (mcpBuiltIn ? MCP_BUILTIN_KEY : null);
      }
      setMcpDirty(true);
      renderMcpList();
      renderMcpDetail();
      showFeedback(mcpFeedback, "");
    } catch (error) {
      showFeedback(mcpFeedback, t("format.jsonError", { error: error.message }), true);
    }
  });

  renderMcpTemplateMenu();

  function renderMcpStatus(status = {}) {
    if (!mcpStatus) return;
    const servers = Array.isArray(status.servers) ? status.servers : [];
    if (servers.length === 0) {
      mcpStatus.textContent = t("mcp.none");
      return;
    }
    mcpStatus.textContent = servers.map(server => {
      const marker = server.status === "connected" ? "●" : server.status === "disabled" ? "○" : "×";
      const tools = `${server.loadedToolCount || 0}/${server.toolCount || 0} tools`;
      const error = server.error ? `\n  ${server.error}` : "";
      return `${marker} ${server.name || server.id} · ${server.status} · ${tools}${error}`;
    }).join("\n");
  }

  // 同一会话内切到别的 tab 再切回来时，不覆盖未保存的草稿。
  async function loadMcpSettings({ force = false } = {}) {
    if (mcpDirty && !force) {
      showFeedback(mcpFeedback, "有未保存的更改，已保留当前编辑内容", true);
      return;
    }
    try {
      const data = await fetch(`${API}/settings/mcp`).then(r => r.json());
      if (!data.ok) throw new Error(data.error || "读取失败");
      applyMcpStatus(data.status);
      setMcpDraft(data.mcp?.servers || [], { dirty: false });
      renderMcpStatus(data.status);
    } catch (error) {
      if (mcpStatus) mcpStatus.textContent = error?.message || "读取 MCP 设置失败";
    }
  }

  if (saveMcpBtn) {
    saveMcpBtn.addEventListener("click", async () => {
      let servers;
      try {
        servers = JSON.parse(mcpServersJson?.value || "[]");
        if (!Array.isArray(servers)) throw new Error(t("dynamic.mcpJsonTopLevel"));
      } catch (error) {
        showFeedback(mcpFeedback, t("format.jsonError", { error: error.message }), true);
        return;
      }
      saveMcpBtn.disabled = true;
      showFeedback(mcpFeedback, "正在保存并连接…");
      try {
        const res = await fetch(`${API}/settings/mcp`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ servers }),
        });
        const data = await res.json();
        if (!data.ok) throw new Error(data.error || "保存失败");
        applyMcpStatus(data.status);
        setMcpDraft(data.mcp?.servers || [], { dirty: false });
        renderMcpStatus(data.status);
        showFeedback(mcpFeedback, t("format.mcpToolsLoaded", { count: data.status?.toolCount || 0 }));
      } catch (error) {
        showFeedback(mcpFeedback, error?.message || "请求失败", true);
      } finally {
        saveMcpBtn.disabled = false;
      }
    });
  }
  // ══════════════════════════════════════════════════════════════════════
  // 米家智能家居
  // ══════════════════════════════════════════════════════════════════════
  const mijiaStatusInfo = document.getElementById("mijia-status-info");
  const mijiaStatusDot = document.getElementById("mijia-status-dot");
  const mijiaLoginSection = document.getElementById("mijia-login-section");
  const mijiaDevicesSection = document.getElementById("mijia-devices-section");
  const mijiaLoginIdle = document.getElementById("mijia-login-idle");
  const mijiaQrBox = document.getElementById("mijia-qr-box");
  const mijiaQrImg = document.getElementById("mijia-qr-img");
  const mijiaQrHint = document.getElementById("mijia-qr-hint");
  const mijiaLoginBtn = document.getElementById("mijia-login-btn");
  const mijiaQrRefresh = document.getElementById("mijia-qr-refresh");
  const mijiaLoginFeedback = document.getElementById("mijia-login-feedback");
  const mijiaDevicesList = document.getElementById("mijia-devices-list");
  const mijiaDevicesFeedback = document.getElementById("mijia-devices-feedback");
  let mijiaPollTimer = null;

  function setConfigDot(dot, ok) {
    if (!dot) return;
    dot.style.background = ok ? "#3ddc97" : "#ffb35c";
    dot.style.boxShadow = ok ? "0 0 8px rgba(61,220,151,0.7)" : "0 0 8px rgba(255,179,92,0.6)";
  }

  async function loadMijiaStatus() {
    try {
      const data = await fetch(`${API}/settings/mijia/status`).then(r => r.json());
      const loggedIn = !!(data.ok && data.loggedIn);
      if (mijiaStatusInfo) mijiaStatusInfo.textContent = loggedIn ? `已连接 · 账号 ${data.userId || ''}` : "未连接";
      setConfigDot(mijiaStatusDot, loggedIn);
      if (mijiaLoginSection) mijiaLoginSection.style.display = loggedIn ? "none" : "";
      if (mijiaDevicesSection) mijiaDevicesSection.style.display = loggedIn ? "" : "none";
      if (loggedIn) loadMijiaDevices();
    } catch (e) {
      if (mijiaStatusInfo) mijiaStatusInfo.textContent = "检测失败";
      setConfigDot(mijiaStatusDot, false);
    }
  }

  function stopMijiaPoll() { if (mijiaPollTimer) { clearTimeout(mijiaPollTimer); mijiaPollTimer = null; } }

  async function startMijiaPoll() {
    stopMijiaPoll();
    const tick = async () => {
      try {
        const data = await fetch(`${API}/settings/mijia/poll`, { method: "POST" }).then(r => r.json());
        if (data.status === "ok") {
          if (mijiaQrHint) mijiaQrHint.textContent = "登录成功！正在加载设备…";
          stopMijiaPoll();
          await loadMijiaStatus();
          if (mijiaLoginFeedback) { mijiaLoginFeedback.textContent = "登录成功"; mijiaLoginFeedback.className = "settings-feedback"; }
          return;
        }
        if (data.status === "expired") {
          if (mijiaQrHint) mijiaQrHint.textContent = data.message || "会话已过期，请刷新二维码";
          stopMijiaPoll();
          return;
        }
        // pending：继续轮询
        if (mijiaQrHint) mijiaQrHint.textContent = data.message || "等待扫码…（米家 App → 我的 → 扫码）";
      } catch (e) { /* 网络抖动，继续轮询 */ }
      mijiaPollTimer = setTimeout(tick, 3000);
    };
    tick();
  }

  async function mijiaDoLogin(forceNew = false) {
    if (mijiaLoginBtn) mijiaLoginBtn.disabled = true;
    if (mijiaLoginFeedback) { mijiaLoginFeedback.textContent = "正在获取二维码…"; mijiaLoginFeedback.className = "settings-feedback"; }
    try {
      const data = await fetch(`${API}/settings/mijia/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceNew }),
      }).then(r => r.json());
      if (!data.ok) throw new Error(data.error || "获取二维码失败");
      if (data.alreadyLoggedIn) {
        await loadMijiaStatus();
        return;
      }
      if (mijiaQrImg && data.qrDataUrl) mijiaQrImg.src = data.qrDataUrl;
      else if (mijiaQrImg && data.qrUrl) mijiaQrImg.src = data.qrUrl;
      if (mijiaLoginIdle) mijiaLoginIdle.style.display = "none";
      if (mijiaQrBox) mijiaQrBox.style.display = "";
      if (mijiaQrHint) mijiaQrHint.textContent = "等待扫码…（米家 App → 我的 → 扫码）";
      if (mijiaLoginFeedback) mijiaLoginFeedback.textContent = "";
      startMijiaPoll();
    } catch (e) {
      if (mijiaLoginFeedback) { mijiaLoginFeedback.textContent = e?.message || "获取二维码失败"; mijiaLoginFeedback.className = "settings-feedback error"; }
      if (mijiaLoginBtn) mijiaLoginBtn.disabled = false;
    }
  }

  async function loadMijiaDevices() {
    if (!mijiaDevicesList) return;
    mijiaDevicesList.innerHTML = '<div class="mcp-card-empty">加载中…</div>';
    try {
      const data = await fetch(`${API}/settings/mijia/devices`).then(r => r.json());
      if (!data.ok) throw new Error(data.error || "获取设备失败");
      const devices = data.devices || [];
      if (!devices.length) {
        mijiaDevicesList.innerHTML = '<div class="mcp-card-empty">未发现设备，请确认米家 App 已登录同一账号</div>';
        return;
      }
      mijiaDevicesList.innerHTML = devices.map((d, i) => {
        const icon = /light|灯/.test(d.name || '') ? '💡' : /air|空调/.test(d.name || '') ? '❄' : /plug|插座/.test(d.name || '') ? '🔌' : '📱';
        return `<div class="mijia-device ${d.online ? '' : 'offline'}" data-i="${i}">
          <div class="mijia-device-icon">${icon}</div>
          <div class="mijia-device-info">
            <div class="mijia-device-name">${escapeHtml(d.name || '未命名设备')}</div>
            <div class="mijia-device-model">${escapeHtml(d.model || '')} · ${d.online ? '在线' : '离线'}</div>
          </div>
          <div class="mijia-device-actions">
            <button data-act="on" type="button">开</button>
            <button data-act="off" type="button">关</button>
            <button data-act="state" type="button">状态</button>
          </div>
        </div>`;
      }).join("");
      mijiaDevicesList._devices = devices;
    } catch (e) {
      mijiaDevicesList.innerHTML = `<div class="mcp-card-empty">${escapeHtml(e?.message || '加载失败')}</div>`;
    }
  }

  async function mijiaSetDevice(i, value) {
    const d = mijiaDevicesList?._devices?.[i];
    if (!d) return;
    if (mijiaDevicesFeedback) { mijiaDevicesFeedback.textContent = "正在发送…"; mijiaDevicesFeedback.className = "settings-feedback"; }
    try {
      const data = await fetch(`${API}/settings/mijia/prop`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "set", did: d.did, siid: d.siid || 2, piid: d.piid || 1, value }),
      }).then(r => r.json());
      if (!data.ok) throw new Error(data.error || "控制失败");
      if (mijiaDevicesFeedback) { mijiaDevicesFeedback.textContent = "已发送"; mijiaDevicesFeedback.className = "settings-feedback"; }
      setTimeout(() => { if (mijiaDevicesFeedback) mijiaDevicesFeedback.textContent = ""; }, 2200);
    } catch (e) {
      if (mijiaDevicesFeedback) { mijiaDevicesFeedback.textContent = e?.message || "控制失败"; mijiaDevicesFeedback.className = "settings-feedback error"; }
    }
  }

  mijiaLoginBtn?.addEventListener("click", () => mijiaDoLogin(false));
  mijiaQrRefresh?.addEventListener("click", () => mijiaDoLogin(true));
  document.getElementById("mijia-devices-refresh")?.addEventListener("click", loadMijiaDevices);
  document.getElementById("mijia-logout-btn")?.addEventListener("click", async () => {
    stopMijiaPoll();
    await fetch(`${API}/settings/mijia/logout`, { method: "POST" });
    if (mijiaLoginIdle) mijiaLoginIdle.style.display = "";
    if (mijiaQrBox) mijiaQrBox.style.display = "none";
    loadMijiaStatus();
  });
  mijiaDevicesList?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const i = Number(btn.closest(".mijia-device")?.dataset.i);
    const act = btn.dataset.act;
    if (act === "on") mijiaSetDevice(i, true);
    else if (act === "off") mijiaSetDevice(i, false);
    else if (act === "state") {
      const d = mijiaDevicesList?._devices?.[i];
      if (!d) return;
      fetch(`${API}/settings/mijia/prop`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "get", did: d.did, siid: d.siid || 2, piid: d.piid || 1 }),
      }).then(r => r.json()).then(data => {
        if (mijiaDevicesFeedback) {
          mijiaDevicesFeedback.textContent = data.ok ? `状态：${JSON.stringify(data.result?.result?.[0] ?? data.result ?? {})}` : (data.error || "读取失败");
          mijiaDevicesFeedback.className = "settings-feedback";
        }
      });
    }
  });
  // 打开设置面板时清理轮询
  window.addEventListener("ella:settings-closed", stopMijiaPoll);

  let lanAccessEntries = [];

  function showSelectedLanAccessEntry() {
    const index = Number(lanAddressSelect?.value || 0);
    const entry = lanAccessEntries[index] || lanAccessEntries[0] || null;
    if (lanAccessUrl) lanAccessUrl.value = entry?.url || "";
    if (lanAccessQr) lanAccessQr.src = entry?.qrDataUrl || "";
    if (lanCertificateQr) lanCertificateQr.src = entry?.certificateQrDataUrl || "";
    if (lanCertificateLink) {
      lanCertificateLink.href = entry?.certificateUrl || "#";
      lanCertificateLink.style.pointerEvents = entry ? "" : "none";
    }
    if (lanSharePanel) lanSharePanel.style.display = entry ? "" : "none";
  }

  function applyLanNetworkSettings(network = {}, { syncToggle = true } = {}) {
    const previousAddress = lanAccessEntries[Number(lanAddressSelect?.value || 0)]?.address;
    if (lanAccessToggle && syncToggle) lanAccessToggle.checked = network.allowLanAccess === true;
    if (lanAccessToken) lanAccessToken.value = network.accessToken || "";
    lanAccessEntries = Array.isArray(network.accessEntries) ? network.accessEntries : [];
    if (lanAddressSelect) {
      lanAddressSelect.innerHTML = "";
      lanAccessEntries.forEach((entry, index) => {
        const option = document.createElement("option");
        option.value = String(index);
        option.textContent = entry.address;
        lanAddressSelect.appendChild(option);
      });
      const previousIndex = lanAccessEntries.findIndex(entry => entry.address === previousAddress);
      lanAddressSelect.value = String(previousIndex >= 0 ? previousIndex : 0);
      lanAddressSelect.disabled = lanAccessEntries.length === 0;
    }
    showSelectedLanAccessEntry();
    if (lanAccessHint) {
      if (!network.allowLanAccess) {
        lanAccessHint.textContent = "开启局域网访问并重启后，这里会生成完整链接和二维码。";
      } else if (network.httpsEnabled) {
        lanAccessHint.textContent = "首次使用先安装根证书并启用完全信任，再扫描访问二维码。完整链接包含访问口令，请勿发给不信任的人。";
      } else {
        lanAccessHint.textContent = "当前未启用 HTTPS，iPad Safari 无法使用麦克风。";
      }
    }
  }

  lanAddressSelect?.addEventListener("change", showSelectedLanAccessEntry);

  const ELLA_CHROME_BROWSER_TOOL_NAMES = [
    "browser_navigate", "browser_navigate_back", "browser_navigate_forward", "browser_reload", "browser_snapshot", "browser_find",
    "browser_click", "browser_type", "browser_fill_form", "browser_select_option",
    "browser_press_key", "browser_hover", "browser_drag", "browser_wait_for",
    "browser_handle_dialog", "browser_tabs", "browser_take_screenshot",
    "browser_console_messages", "browser_resize", "browser_close",
  ];

  async function loadSecuritySettings() {
    try {
      const { security, network } = await fetch(`${API}/settings/security`).then(r => r.json());
      syncPermissionModeUI(security.permissionMode || "full");
      if (fileSandboxToggle) fileSandboxToggle.checked = security.fileSandbox === true;
      if (execSandboxToggle) execSandboxToggle.checked = security.execSandbox === true;
      applyLanNetworkSettings(network);
      restartSecurityBtn?.classList.add("hidden");
      document.querySelectorAll(".security-blocked-tool").forEach(cb => {
        const blocked = security.blockedTools || [];
        cb.checked = cb.value === "chrome_devtools_browser"
          ? ELLA_CHROME_BROWSER_TOOL_NAMES.every(name => blocked.includes(name))
          : blocked.includes(cb.value);
      });
    } catch {}
  }

  const securityAutosave = createSettingsAutosave(async () => {
    const blockedTools = [...document.querySelectorAll(".security-blocked-tool")]
      .filter(cb => cb.checked)
      .map(cb => cb.value);
    const body = {
      permissionMode: permissionModeSelect ? permissionModeSelect.value : "full",
      fileSandbox: fileSandboxToggle ? fileSandboxToggle.checked : false,
      execSandbox: execSandboxToggle ? execSandboxToggle.checked : false,
      allowLanAccess: lanAccessToggle ? lanAccessToggle.checked : false,
      blockedTools,
    };
    const res = await fetch(`${API}/settings/security`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "安全设置保存失败");
    syncPermissionModeUI(data.security?.permissionMode || body.permissionMode);
    applyLanNetworkSettings(data.network, {
      syncToggle: lanAccessToggle?.checked === body.allowLanAccess,
    });
    if (data.network?.restartRequired) {
      restartSecurityBtn?.classList.remove("hidden");
      return { message: "安全设置已自动保存 · 重启后生效" };
    }
    return { message: "安全设置已自动保存 · 立即生效" };
  }, { feedback: securityFeedback });

  [
    permissionModeSelect,
    fileSandboxToggle,
    execSandboxToggle,
    lanAccessToggle,
    ...document.querySelectorAll(".security-blocked-tool"),
  ].filter(Boolean).forEach(el => {
    el.addEventListener("change", () => securityAutosave.schedule({ immediate: true }));
  });

  if (restartSecurityBtn) {
    restartSecurityBtn.addEventListener("click", async () => {
      restartSecurityBtn.disabled = true;
      try {
        await fetch(`${API}/admin/restart`, { method: "POST" });
        showFeedback(securityFeedback, "正在重启…");
      } catch {
        showFeedback(securityFeedback, "重启请求失败，请手动重启应用", true);
        restartSecurityBtn.disabled = false;
      }
    });
  }

  const socialAutosave = createSettingsAutosave(async () => {
    const updates = {};
    const submittedFields = [];
    for (const [fieldId, envKey] of Object.entries(SOCIAL_FIELD_MAP)) {
      const el = document.getElementById(fieldId);
      const value = el?.value?.trim() || "";
      if (value) {
        updates[envKey] = value;
        submittedFields.push([el, value]);
      }
    }
    if (Object.keys(updates).length === 0) {
      return { skipped: true, message: "" };
    }
    const res = await fetch(`${API}/settings/social`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updates),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "社交媒体配置保存失败");
    for (const [el, submittedValue] of submittedFields) {
      if (el.value.trim() === submittedValue) el.value = "";
    }
    await loadSocialSettings();
    return { message: "社交媒体配置已自动保存" };
  }, { feedback: socialFeedback });

  bindDebouncedAutosave(
    Object.keys(SOCIAL_FIELD_MAP).map(id => document.getElementById(id)),
    socialAutosave,
  );

  const temperatureAutosave = createSettingsAutosave(async () => {
    const temperature = parseFloat(tempSlider?.value ?? "0.5");
    const res = await fetch(`${API}/settings/temperature`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ temperature }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "模型温度保存失败");
    if (cachedLlm) cachedLlm.temperature = data.temperature;
    return { message: `模型温度已设为 ${data.temperature.toFixed(2)}` };
  }, { feedback: tempFeedback, delay: 350 });

  if (tempSlider && tempVal) {
    tempSlider.addEventListener("input", () => {
      tempVal.textContent = parseFloat(tempSlider.value).toFixed(2);
      temperatureAutosave.schedule();
    });
    tempSlider.addEventListener("change", () => temperatureAutosave.schedule({ immediate: true }));
  }

  const THINKING_LEVEL_LABELS = {
    low: "低 · 快速省额",
    medium: "中 · 默认平衡",
    high: "高 · 深度思考",
    ultra: "Ultra · 最强推理",
  };
  const thinkingAutosave = createSettingsAutosave(async () => {
    const level = THINKING_SLIDER_LEVELS[thinkingSliderIndex].id;
    if (cachedLlm?.apiFormat === "chat-completions") {
      return { skipped: true, message: t("settings.chatThinkingHint") };
    }
    const res = await fetch(`${API}/settings/thinking`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ thinkingLevel: level }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "推理强度保存失败");
    if (cachedLlm) {
      cachedLlm.thinkingLevel = data.thinkingLevel;
      cachedLlm.thinking = data.thinking;
    }
    return { message: `已切换为${THINKING_LEVEL_LABELS[level] || level} · 下一轮生效` };
  }, { feedback: thinkingFeedback, delay: 120 });

  if (thinkingRail) {
    let activePointerId = null;
    let dragging = false;
    const applyFromPointer = (e, isDragging) => {
      const rect = thinkingRail.getBoundingClientRect();
      const t = Math.max(0, Math.min(1, (e.clientX - rect.left - 15) / Math.max(1, rect.width - 30)));
      const dot = e.target?.closest?.(".thinking-dot");
      const forcedIndex = dot ? Number(dot.dataset.i) : null;
      const idx = Number.isInteger(forcedIndex)
        ? Math.max(0, Math.min(THINKING_SLIDER_LEVELS.length - 1, forcedIndex))
        : Math.round(t * (THINKING_SLIDER_LEVELS.length - 1));
      setThinkingSlider(THINKING_SLIDER_LEVELS[idx].id, {
        continuousT: forcedIndex == null ? t : null,
        dragging: isDragging,
      });
    };
    thinkingRail.addEventListener("pointerdown", (e) => {
      if (thinkingRail.getAttribute("aria-disabled") === "true") return;
      e.preventDefault();
      dragging = true;
      activePointerId = e.pointerId;
      try { thinkingRail.setPointerCapture(e.pointerId); } catch {}
      applyFromPointer(e, true);
    });
    thinkingRail.addEventListener("pointermove", (e) => {
      if (!dragging || e.pointerId !== activePointerId) return;
      applyFromPointer(e, true);
    });
    const finishDrag = (e) => {
      if (!dragging || (activePointerId != null && e.pointerId !== activePointerId)) return;
      dragging = false;
      activePointerId = null;
      try { thinkingRail.releasePointerCapture(e.pointerId); } catch {}
      applyFromPointer(e, false);
      setThinkingSlider(THINKING_SLIDER_LEVELS[thinkingSliderIndex].id);
      thinkingAutosave.schedule({ immediate: true });
    };
    thinkingRail.addEventListener("pointerup", finishDrag);
    thinkingRail.addEventListener("pointercancel", finishDrag);
    thinkingRail.addEventListener("keydown", (e) => {
      if (thinkingRail.getAttribute("aria-disabled") === "true") return;
      let next = thinkingSliderIndex;
      if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(3, next + 1);
      else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = Math.max(0, next - 1);
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = 3;
      else return;
      e.preventDefault();
      setThinkingSlider(THINKING_SLIDER_LEVELS[next].id);
      thinkingAutosave.schedule({ immediate: true });
    });
  }

  // 旧版 Thinking checkbox 兼容
  if (thinkingToggle) {
    thinkingToggle.addEventListener("change", () => {
      setThinkingSlider(thinkingToggle.checked ? "high" : "medium");
      thinkingAutosave.schedule({ immediate: true });
    });
  }

  copyLanTokenBtn?.addEventListener("click", async () => {
    const token = lanAccessToken?.value?.trim();
    if (!token) {
      showFeedback(securityFeedback, "请先开启局域网访问并保存", true);
      return;
    }
    try {
      await navigator.clipboard.writeText(token);
      showFeedback(securityFeedback, "访问口令已复制");
    } catch {
      showFeedback(securityFeedback, "复制失败，请手动选择口令", true);
    }
  });

  copyLanUrlBtn?.addEventListener("click", async () => {
    const url = lanAccessUrl?.value?.trim();
    if (!url) {
      showFeedback(securityFeedback, "请先开启局域网访问并重启", true);
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      showFeedback(securityFeedback, "完整访问链接已复制");
    } catch {
      lanAccessUrl.focus();
      lanAccessUrl.select();
      showFeedback(securityFeedback, "已选中链接，请手动复制", true);
    }
  });

  const contextWindowAutosave = createSettingsAutosave(async () => {
    const body = {
      chatMessageLimit: Number(chatContextSlider?.value || 20),
      toolCallLimit: Number(toolContextSlider?.value || 0),
    };
    const res = await fetch(`${API}/settings/context-window`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "上下文设置保存失败");
    if (cachedLlm) cachedLlm.contextWindow = data.contextWindow;
    return { message: "上下文设置已自动保存 · 下一轮生效" };
  }, { feedback: contextWindowFeedback, delay: 350 });

  if (chatContextSlider) {
    chatContextSlider.addEventListener("input", () => {
      syncContextWindowControls("chat");
      contextWindowAutosave.schedule();
    });
    chatContextSlider.addEventListener("change", () => contextWindowAutosave.schedule({ immediate: true }));
  }
  if (toolContextSlider) {
    toolContextSlider.addEventListener("input", () => {
      syncContextWindowControls("tool");
      contextWindowAutosave.schedule();
    });
    toolContextSlider.addEventListener("change", () => contextWindowAutosave.schedule({ immediate: true }));
  }
  syncContextWindowControls();

  const VOICE_LANG_KEY       = "ella-voice-lang";
  const VOICE_AUTO_SEND_KEY  = "ella-voice-auto-send";
  const VOICE_AUTO_MIC_KEY   = "ella-voice-auto-mic";
  const VOICE_THRESHOLD_KEY  = "ella-voice-threshold";
  const VOICE_PROVIDER_KEY   = "ella-voice-provider";
  const VOICE_MIC_DEVICE_KEY = "ella-voice-mic-device-id";

  function applyVoiceProviderUI(provider) {
    const panels = {
      aliyun: "voice-cred-aliyun",
      volcengine: "voice-cred-volcengine",
      tencent: "voice-cred-tencent",
      xunfei: "voice-cred-xunfei",
      local: "voice-cred-local",
    };
    for (const [key, id] of Object.entries(panels)) {
      if (!id) continue;
      const el = document.getElementById(id);
      if (el) el.style.display = key === provider ? "" : "none";
    }
  }

  function detectVoiceProviderFromKey(key) {
    const value = (key || "").trim();
    if (!value) return null;
    if (/^sk-[A-Za-z0-9_\-.]{20,}$/.test(value)) {
      return { provider: "aliyun", label: "阿里云 ASR", fieldId: "voice-aliyun-key" };
    }
    if (/^AKID/i.test(value)) {
      return { provider: "tencent", label: "腾讯云 ASR", fieldId: "voice-tencent-sid" };
    }
    if (/^\d{6,10}$/.test(value)) {
      return { provider: "xunfei", label: "科大讯飞", fieldId: "voice-xunfei-appid" };
    }
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
      return {
        provider: "volcengine",
        label: "火山豆包 ASR",
        fieldId: "voice-volc-apikey",
      };
    }
    return null;
  }

  function setVoiceMicStatus(message, isError = false) {
    if (!voiceMicStatus) return;
    voiceMicStatus.textContent = message;
    voiceMicStatus.style.color = isError ? "var(--warm)" : "var(--dim)";
  }

  async function loadMicrophoneDevices({ requestPermission = false } = {}) {
    if (!voiceMicSelect) return;
    if (!navigator.mediaDevices?.enumerateDevices) {
      voiceMicSelect.disabled = true;
      setVoiceMicStatus(
        window.isSecureContext === false
          ? "当前局域网页面不是安全上下文，Safari 无法使用麦克风；请改用 HTTPS 安全访问链接。"
          : "当前环境不支持麦克风设备枚举，将使用系统默认麦克风。",
        true,
      );
      return;
    }

    const savedDeviceId = localStorage.getItem(VOICE_MIC_DEVICE_KEY) || "";
    const preferredDeviceId = voiceMicSelect.value || savedDeviceId;
    let permissionError = null;

    voiceMicSelect.disabled = true;
    if (voiceRefreshMicsBtn) voiceRefreshMicsBtn.disabled = true;

    try {
      if (requestPermission && navigator.mediaDevices.getUserMedia) {
        try {
          const permissionStream = await navigator.mediaDevices.getUserMedia({ audio: true });
          permissionStream.getTracks().forEach(track => track.stop());
        } catch (err) {
          permissionError = err;
        }
      }

      const devices = (await navigator.mediaDevices.enumerateDevices())
        .filter(device => device.kind === "audioinput");

      voiceMicSelect.innerHTML = "";
      const defaultOption = document.createElement("option");
      defaultOption.value = "";
      defaultOption.textContent = t("voice.defaultMic");
      voiceMicSelect.appendChild(defaultOption);

      devices.forEach((device, index) => {
        const option = document.createElement("option");
        option.value = device.deviceId;
        option.textContent = device.label || t("format.microphone", { count: index + 1 });
        voiceMicSelect.appendChild(option);
      });

      const selectedStillExists = !preferredDeviceId || devices.some(device => device.deviceId === preferredDeviceId);
      voiceMicSelect.value = selectedStillExists ? preferredDeviceId : "";
      if (!selectedStillExists && savedDeviceId) localStorage.removeItem(VOICE_MIC_DEVICE_KEY);

      const hasLabels = devices.some(device => device.label);
      if (permissionError) {
        setVoiceMicStatus("未获得麦克风权限，仍可使用系统默认麦克风；点刷新可重新授权。", true);
      } else if (!devices.length) {
        setVoiceMicStatus("未检测到独立麦克风，将使用系统默认麦克风。");
      } else if (!hasLabels) {
        setVoiceMicStatus(t("format.micsDetectedPermission", { count: devices.length }));
      } else {
        setVoiceMicStatus(t("format.micsDetected", { count: devices.length }));
      }
    } catch {
      setVoiceMicStatus("麦克风列表读取失败，将使用系统默认麦克风。", true);
    } finally {
      voiceMicSelect.disabled = false;
      if (voiceRefreshMicsBtn) voiceRefreshMicsBtn.disabled = false;
    }
  }

  function setVoiceOutputStatus(message, isError = false) {
    if (!voiceOutputStatus) return;
    voiceOutputStatus.textContent = message;
    voiceOutputStatus.style.color = isError ? "var(--warm)" : "var(--dim)";
  }

  // 填充"语音输出设备"下拉。结构对齐麦克风选择器：第一项=自动，其余=具体设备；
  // 虚拟/串流设备打标提示用户它们不会真正出声。
  async function loadOutputDevices({ requestPermission = false } = {}) {
    if (!voiceOutputSelect) return;
    if (!('setSinkId' in HTMLMediaElement.prototype)) {
      voiceOutputSelect.disabled = true;
      setVoiceOutputStatus("当前环境不支持指定输出设备，将使用系统默认。", true);
      return;
    }
    const savedDeviceId = getOutputPreference();
    const preferred = voiceOutputSelect.value || savedDeviceId;
    voiceOutputSelect.disabled = true;
    if (voiceRefreshOutputsBtn) voiceRefreshOutputsBtn.disabled = true;
    try {
      // label/deviceId 需要媒体权限；点"刷新"时主动请求一次，平时静默枚举
      if (requestPermission && navigator.mediaDevices?.getUserMedia) {
        try {
          const s = await navigator.mediaDevices.getUserMedia({ audio: true });
          s.getTracks().forEach(t => t.stop());
        } catch {}
      }
      const outs = await listOutputDevices();
      // 只列真实可选设备（隐藏 default/communications 别名，避免和"自动"重复）
      const selectable = outs.filter(d => !d.isDefault && d.label);
      voiceOutputSelect.innerHTML = "";
      const autoOpt = document.createElement("option");
      autoOpt.value = "";
      autoOpt.textContent = t("voice.autoOutput");
      voiceOutputSelect.appendChild(autoOpt);
      selectable.forEach((d, i) => {
        const opt = document.createElement("option");
        opt.value = d.deviceId;
        opt.textContent = (d.label || t("format.outputDevice", { count: i + 1 })) + (d.isVirtual ? t("format.virtualOutput") : "");
        voiceOutputSelect.appendChild(opt);
      });
      const stillExists = !preferred || selectable.some(d => d.deviceId === preferred);
      voiceOutputSelect.value = stillExists ? preferred : "";
      if (!stillExists && savedDeviceId) setOutputPreference(""); // 钉的设备没了 → 回到自动

      const hasLabels = selectable.some(d => d.label);
      if (!selectable.length) {
        setVoiceOutputStatus("未检测到独立扬声器/耳机，点刷新并授权后可显示。");
      } else if (!hasLabels) {
        setVoiceOutputStatus("点刷新并授权后可显示设备完整名称。");
      } else {
        setVoiceOutputStatus("语音从这里发声。默认自动；拔耳机会自动切回扬声器，不被虚拟声卡占用。");
      }
    } catch {
      setVoiceOutputStatus("输出设备列表读取失败，将使用系统默认。", true);
    } finally {
      voiceOutputSelect.disabled = false;
      if (voiceRefreshOutputsBtn) voiceRefreshOutputsBtn.disabled = false;
    }
  }

  voiceRefreshOutputsBtn?.addEventListener("click", () => loadOutputDevices({ requestPermission: true }));
  // 选择即时生效（无需点保存）：写偏好 → 模块自动把在播语音切过去并复评横幅
  voiceOutputSelect?.addEventListener("change", () => {
    setOutputPreference(voiceOutputSelect.value || "");
    setVoiceOutputStatus(voiceOutputSelect.value ? "已切换，立即生效。" : "已设为自动，立即生效。");
    voiceAutosave.schedule({ immediate: true });
  });

  const voiceProviderSelect = document.getElementById("voice-provider-select");

  function selectUyghurProviderIfNeeded({ announce = false, persist = false } = {}) {
    if (!/^ug(?:-|$)/i.test(voiceLangSelect?.value || "")) return false;
    if (!voiceProviderSelect || voiceProviderSelect.value === "xunfei") return false;
    voiceProviderSelect.value = "xunfei";
    localStorage.setItem(VOICE_PROVIDER_KEY, "xunfei");
    applyVoiceProviderUI("xunfei");
    if (announce) showFeedback(voiceFeedback, t("voice.uyghurProviderSelected"));
    if (persist) voiceAutosave.schedule({ immediate: true });
    return true;
  }

  if (voiceProviderSelect) {
    voiceProviderSelect.addEventListener("change", () => {
      if (/^ug(?:-|$)/i.test(voiceLangSelect?.value || "") && voiceProviderSelect.value !== "xunfei") {
        voiceProviderSelect.value = "xunfei";
        showFeedback(voiceFeedback, t("voice.uyghurProviderSelected"));
      }
      applyVoiceProviderUI(voiceProviderSelect.value);
      voiceAutosave.schedule({ immediate: true });
    });
  }

  const voiceAutoKey = document.getElementById("voice-auto-key");
  const voiceAutoDetect = document.getElementById("voice-auto-detect");
  if (voiceAutoKey) {
    voiceAutoKey.addEventListener("input", () => {
      const detected = detectVoiceProviderFromKey(voiceAutoKey.value);
      if (!detected) {
        if (voiceAutoDetect) voiceAutoDetect.textContent = voiceAutoKey.value.trim() ? "未识别" : "";
        return;
      }
      if (voiceProviderSelect) voiceProviderSelect.value = detected.provider;
      applyVoiceProviderUI(detected.provider);
      const target = document.getElementById(detected.fieldId);
      if (target) target.value = voiceAutoKey.value.trim();
      for (const [id, value] of Object.entries(detected.defaults || {})) {
        const el = document.getElementById(id);
        if (el && !el.value.trim()) el.value = value;
      }
      if (voiceAutoDetect) voiceAutoDetect.textContent = detected.label;
      voiceAutosave.schedule();
    });
  }

  async function loadMapSettings() {
    const status = document.getElementById("settings-map-status");
    const dot = document.getElementById("settings-map-status-dot");
    try {
      const data = await fetch(`${API}/settings/map`).then(r => r.json());
      const map = data?.map || {};
      if (status) {
        status.textContent = map.configured
          ? t("format.mapConfigured")
          : t("format.mapStatus", {
            key: map.keyConfigured ? t("common.configured") : t("common.notConfigured"),
            security: map.securityConfigured ? t("common.configured") : t("common.notConfigured"),
          });
      }
      if (dot) {
        dot.textContent = "●";
        dot.className = `settings-config-dot ${map.configured ? "active" : "inactive"}`;
      }
    } catch {
      if (status) status.textContent = "读取配置失败";
      if (dot) dot.className = "settings-config-dot inactive";
    }
  }

  function syncHeartbeatControls() {
    if (heartbeatInterval) {
      heartbeatInterval.setAttribute(
        "aria-label",
        heartbeatToggle?.checked === false ? "重新启用心跳后使用的默认间隔（分钟）" : "默认心跳间隔（分钟）",
      );
    }
  }

  function applyVoiceConfigStatus(voice = null, error = "") {
    const el = document.getElementById("voice-config-status");
    if (!el) return;
    if (error) {
      el.textContent = error;
      el.style.color = "var(--warm)";
      return;
    }
    const provider = voice?.voiceProvider || "aliyun";
    const definitions = {
      local: { label: "本地 Whisper（离线·中英文）", keys: [] },
      aliyun: { label: t("voice.aliyunAsr"), keys: ["aliyunApiKey"] },
      volcengine: { label: t("voice.volcAsr"), keys: ["volcAsrApiKey"] },
      tencent: { label: t("voice.tencentAsr"), keys: ["tencentSecretId", "tencentSecretKey", "tencentAppId"] },
      xunfei: { label: t("voice.xunfeiAsr"), keys: ["xunfeiAppId", "xunfeiApiKey"] },
    };
    const definition = definitions[provider] || definitions.aliyun;
    const configured = definition.keys.length === 0
      || definition.keys.every(key => voice?.[key]?.configured === true);
    el.textContent = configured
      ? t("format.hostVoiceConfigured", { provider: definition.label })
      : t("format.hostVoiceIncomplete", { provider: definition.label });
    el.style.color = configured ? "var(--ok, #4caf50)" : "var(--dim)";
  }

  // settings.js 与 app.js 是独立 ES module，无法直接调用 app.js 的 applyHeartbeatConfig。
  // 通过事件通知 app.js 更新心跳监控显示，避免 ReferenceError: applyHeartbeatConfig is not defined。
  function applyHeartbeatConfig(heartbeat = {}) {
    try {
      window.dispatchEvent(new CustomEvent('ella:heartbeat-config', { detail: heartbeat }));
    } catch (_) {}
  }

  async function loadHeartbeatSettings() {
    try {
      const response = await fetch(`${API}/settings/heartbeat`);
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || "读取失败");
      const heartbeat = data.heartbeat || {};
      applyHeartbeatConfig(heartbeat);
      if (heartbeatToggle) heartbeatToggle.checked = heartbeat.enabled !== false;
      if (heartbeatInterval) heartbeatInterval.value = String(heartbeat.defaultIntervalMinutes || 20);
      syncHeartbeatControls();
    } catch (err) {
      showFeedback(heartbeatFeedback, err.message || "读取心跳设置失败", true);
    }
  }

  const heartbeatAutosave = createSettingsAutosave(async () => {
    const defaultIntervalMinutes = Number(heartbeatInterval?.value);
    if (!Number.isInteger(defaultIntervalMinutes) || defaultIntervalMinutes < 1 || defaultIntervalMinutes > 1440) {
      throw new Error("请输入 1–1440 之间的整数分钟");
    }
    const response = await fetch(`${API}/settings/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        enabled: heartbeatToggle?.checked !== false,
        defaultIntervalMinutes,
      }),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || "心跳设置保存失败");
    applyHeartbeatConfig(data.heartbeat);
    syncHeartbeatControls();
    return { message: data.heartbeat?.enabled ? "心跳设置已自动保存并生效" : "心跳已关闭" };
  }, { feedback: heartbeatFeedback });

  heartbeatToggle?.addEventListener("change", () => {
    syncHeartbeatControls();
    heartbeatAutosave.schedule({ immediate: true });
  });
  heartbeatInterval?.addEventListener("input", () => heartbeatAutosave.schedule());
  heartbeatInterval?.addEventListener("blur", () => heartbeatAutosave.schedule({ immediate: true }));
  heartbeatInterval?.addEventListener("change", () => heartbeatAutosave.schedule({ immediate: true }));

  const mapAutosave = createSettingsAutosave(async () => {
    const jsKey = mapKeyInput?.value?.trim() || "";
    const securityCode = mapSecurityInput?.value?.trim() || "";
    if (!jsKey && !securityCode) return { skipped: true, message: "" };
    const response = await fetch(`${API}/settings/map`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsKey, securityCode }),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || "地图配置保存失败");
    await loadMapSettings();
    return { message: data.map?.configured ? "地图服务已自动启用" : "地图配置已自动保存 · 请补全配置" };
  }, { feedback: mapFeedback });

  bindDebouncedAutosave([mapKeyInput, mapSecurityInput], mapAutosave);
  mapKeyToggle?.addEventListener("click", () => {
    updateSecretVisibility(mapKeyInput, mapKeyToggle, mapKeyInput?.type === "password", "Web 端 Key");
  });
  mapSecurityToggle?.addEventListener("click", () => {
    updateSecretVisibility(mapSecurityInput, mapSecurityToggle, mapSecurityInput?.type === "password", "安全密钥");
  });

  if (clearMapBtn) {
    clearMapBtn.addEventListener("click", async () => {
      clearMapBtn.disabled = true;
      try {
        const response = await fetch(`${API}/settings/map`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clear: true }),
        });
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.error || "清除失败");
        if (mapKeyInput) mapKeyInput.value = "";
        if (mapSecurityInput) mapSecurityInput.value = "";
        updateSecretVisibility(mapKeyInput, mapKeyToggle, false, "Web 端 Key");
        updateSecretVisibility(mapSecurityInput, mapSecurityToggle, false, "安全密钥");
        showFeedback(mapFeedback, "地图配置已清除");
        loadMapSettings();
      } catch (err) {
        showFeedback(mapFeedback, err.message || "清除失败", true);
      } finally {
        clearMapBtn.disabled = false;
      }
    });
  }

  function setVolcAsrKeyVisible(visible) {
    volcAsrKeyVisible = Boolean(visible);
    updateSecretVisibility(volcAsrKeyInput, volcAsrKeyToggle, volcAsrKeyVisible);
  }

  volcAsrKeyToggle?.addEventListener("click", () => {
    setVolcAsrKeyVisible(!volcAsrKeyVisible);
  });

  voiceRefreshMicsBtn?.addEventListener("click", () => {
    loadMicrophoneDevices({ requestPermission: true });
  });

  voiceMicSelect?.addEventListener("change", () => {
    setVoiceMicStatus("正在自动保存；重新开启语音对话后生效。");
  });

  navigator.mediaDevices?.addEventListener?.("devicechange", () => {
    if (!overlay.hidden) { loadMicrophoneDevices(); loadOutputDevices(); }
  });

  async function loadVoiceSettings() {
    const autoSend   = document.getElementById("voice-auto-send");
    if (voiceLangSelect) voiceLangSelect.value = localStorage.getItem(VOICE_LANG_KEY) || "zh-CN";
    if (autoSend) autoSend.checked = localStorage.getItem(VOICE_AUTO_SEND_KEY) !== "false";
    const autoMic = document.getElementById("voice-auto-mic");
    if (autoMic) autoMic.checked = localStorage.getItem(VOICE_AUTO_MIC_KEY) === "true";
    const spacePtt = document.getElementById("voice-space-ptt");
    if (spacePtt) spacePtt.checked = localStorage.getItem(VOICE_SPACE_PTT_KEY) !== "false";
    const savedThresh = parseFloat(localStorage.getItem(VOICE_THRESHOLD_KEY) || "0.008");
    if (voiceThreshSlider) voiceThreshSlider.value = String(savedThresh);
    if (voiceThreshVal)    voiceThreshVal.textContent = savedThresh.toFixed(3);
    await loadMicrophoneDevices();
    await loadOutputDevices();

    let savedProvider = localStorage.getItem(VOICE_PROVIDER_KEY) || "aliyun";
    try {
      const resp = await fetch(`${API}/settings/voice`);
      const data = await resp.json().catch(() => ({}));
      if (resp.status === 403) {
        showFeedback(voiceFeedback, "局域网访问未配对，请使用带口令的访问链接", true);
        applyVoiceConfigStatus(null, "无法读取主机配置：局域网访问尚未配对");
      }
      if (resp.ok && data?.voice?.voiceProvider) {
        savedProvider = data.voice.voiceProvider;
        localStorage.setItem(VOICE_PROVIDER_KEY, savedProvider);
        applyVoiceConfigStatus(data.voice);
      }
      // 回填本地 Whisper 模型
      const savedLocalModel = data?.voice?.localModel;
      const localModelSel = document.getElementById("voice-local-model");
      if (localModelSel && savedLocalModel) localModelSel.value = savedLocalModel;
      const savedVolcAsrKey = data?.voice?.volcAsrApiKey?.value;
      if (volcAsrKeyInput) volcAsrKeyInput.value = typeof savedVolcAsrKey === "string" ? savedVolcAsrKey : "";
    } catch {
      applyVoiceConfigStatus(null, "无法读取主机上的语音识别配置");
    }
    if (voiceProviderSelect) voiceProviderSelect.value = savedProvider;
    selectUyghurProviderIfNeeded({ persist: true });
    savedProvider = voiceProviderSelect?.value || savedProvider;
    applyVoiceProviderUI(savedProvider);
  }

  if (voiceThreshSlider && voiceThreshVal) {
    voiceThreshSlider.addEventListener("input", () => {
      voiceThreshVal.textContent = parseFloat(voiceThreshSlider.value).toFixed(3);
      voiceAutosave.schedule();
    });
    voiceThreshSlider.addEventListener("change", () => voiceAutosave.schedule({ immediate: true }));
  }

  const voiceAutosave = createSettingsAutosave(async () => {
    const lang = document.getElementById("voice-lang-select")?.value || "zh-CN";
    const autoSend = document.getElementById("voice-auto-send")?.checked ?? true;
    const autoMic = document.getElementById("voice-auto-mic")?.checked ?? false;
    const spacePtt = document.getElementById("voice-space-ptt")?.checked ?? true;
    const threshold = parseFloat(voiceThreshSlider?.value ?? "0.008");
    const provider = voiceProviderSelect?.value || "aliyun";
    const micDeviceId = voiceMicSelect?.value || "";

    localStorage.setItem(VOICE_LANG_KEY, lang);
    localStorage.setItem(VOICE_AUTO_SEND_KEY, String(autoSend));
    localStorage.setItem(VOICE_AUTO_MIC_KEY, String(autoMic));
    localStorage.setItem(VOICE_SPACE_PTT_KEY, String(spacePtt));
    localStorage.setItem(VOICE_THRESHOLD_KEY, String(threshold));
    localStorage.setItem(VOICE_PROVIDER_KEY, provider);
    if (micDeviceId) localStorage.setItem(VOICE_MIC_DEVICE_KEY, micDeviceId);
    else localStorage.removeItem(VOICE_MIC_DEVICE_KEY);

    window.dispatchEvent(new CustomEvent("ella:voice-threshold", { detail: { threshold } }));
    window.dispatchEvent(new CustomEvent("ella:space-ptt-change", { detail: { enabled: spacePtt } }));
    const micLabel = voiceMicSelect?.selectedOptions?.[0]?.textContent || t("voice.defaultMic");
    setVoiceMicStatus(t("format.currentMic", { microphone: micLabel }));

    const body = { voiceProvider: provider };
    // 本地 Whisper 模型（随 voice 配置一起保存，后端 getVoiceRuntimeConfig 会回传）
    const localModel = document.getElementById("voice-local-model")?.value?.trim();
    if (localModel) body.localModel = localModel;
    const credentialFields = [
      ["voice-aliyun-key", "aliyunApiKey"],
      ["voice-tencent-sid", "tencentSecretId"],
      ["voice-tencent-skey", "tencentSecretKey"],
      ["voice-tencent-appid", "tencentAppId"],
      ["voice-xunfei-appid", "xunfeiAppId"],
      ["voice-xunfei-apikey", "xunfeiApiKey"],
      ["voice-volc-apikey", "volcAsrApiKey"],
    ];
    for (const [id, key] of credentialFields) {
      const value = document.getElementById(id)?.value?.trim();
      if (value) body[key] = value;
    }

    const response = await fetch(`${API}/settings/voice`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || "语音识别配置保存失败");
    for (const [id, key] of credentialFields) {
      if (id === "voice-volc-apikey" || id === "voice-tencent-appid" || id === "voice-xunfei-appid") continue;
      const el = document.getElementById(id);
      if (el && body[key] && el.value.trim() === body[key]) el.value = "";
    }
    if (voiceAutoKey?.value.trim() && credentialFields.some(([, key]) => body[key] === voiceAutoKey.value.trim())) {
      voiceAutoKey.value = "";
      if (voiceAutoDetect) voiceAutoDetect.textContent = "";
    }
    applyVoiceConfigStatus(data.voice || null);
    return { message: "语音设置已自动保存" };
  }, { feedback: voiceFeedback });

  const immediateVoiceControls = [
    voiceLangSelect,
    voiceMicSelect,
    document.getElementById("voice-auto-send"),
    document.getElementById("voice-auto-mic"),
    document.getElementById("voice-space-ptt"),
  ].filter(Boolean);
  voiceLangSelect?.addEventListener("change", () => selectUyghurProviderIfNeeded({ announce: true }));
  for (const el of immediateVoiceControls) {
    el.addEventListener("change", () => voiceAutosave.schedule({ immediate: true }));
  }
  bindDebouncedAutosave([
    voiceAutoKey,
    ...[
      "voice-aliyun-key",
      "voice-tencent-sid",
      "voice-tencent-skey",
      "voice-tencent-appid",
      "voice-xunfei-appid",
      "voice-xunfei-apikey",
      "voice-volc-apikey",
    ].map(id => document.getElementById(id)),
  ], voiceAutosave);

  initTTSSettings({ createAutosave: createSettingsAutosave, feedback: voiceFeedback });

  const memoryGraphToggle = document.getElementById("settings-memory-graph-toggle");
  const memoryGraphFeedback = document.getElementById("settings-memory-graph-feedback");
  if (memoryGraphToggle) {
    memoryGraphToggle.checked = localStorage.getItem(MEMORY_GRAPH_STORAGE_KEY) !== "false";
    memoryGraphToggle.addEventListener("change", () => {
      localStorage.setItem(MEMORY_GRAPH_STORAGE_KEY, String(memoryGraphToggle.checked));
      localPreferenceAutosave.schedule({ immediate: true });
      if (memoryGraphFeedback) {
        memoryGraphFeedback.textContent = "下次刷新页面后生效";
        memoryGraphFeedback.className = "settings-feedback";
        setTimeout(() => { memoryGraphFeedback.textContent = ""; }, 3000);
      }
    });
  }

  // ── 音乐播放背景：封面取色 / 指定壁纸 ──
  const musicNimoToggle = document.getElementById("settings-music-nimo-toggle");
  const musicNimoFeedback = document.getElementById("settings-music-nimo-feedback");
  const musicBgModeSelect = document.getElementById("settings-music-bg-mode");
  const musicWallpaperRow = document.getElementById("music-wallpaper-row");
  const musicWallpaperInput = document.getElementById("settings-music-wallpaper");
  const musicBgFeedback = document.getElementById("settings-music-bg-feedback");
  const refreshMusicBgRow = () => {
    const enabled = getMusicColorEnabled();
    if (musicBgModeSelect) musicBgModeSelect.disabled = !enabled;
    if (musicWallpaperRow) {
      musicWallpaperRow.classList.toggle("visible", enabled && musicBgModeSelect?.value === "wallpaper");
    }
  };
  if (musicNimoToggle) {
    musicNimoToggle.checked = getMusicColorEnabled();
    refreshMusicBgRow();
    musicNimoToggle.addEventListener("change", () => {
      setMusicColorEnabled(musicNimoToggle.checked);
      refreshMusicBgRow();
      if (musicNimoFeedback) {
        musicNimoFeedback.textContent = musicNimoToggle.checked ? "已开启（测试功能）" : "已关闭，不再取色";
        musicNimoFeedback.className = "settings-feedback";
        setTimeout(() => { musicNimoFeedback.textContent = ""; }, 2600);
      }
    });
  }
  if (musicBgModeSelect) {
    musicBgModeSelect.value = getMusicBgMode();
    refreshMusicBgRow();
    musicBgModeSelect.addEventListener("change", () => {
      setMusicBgMode(musicBgModeSelect.value);
      refreshMusicBgRow();
      if (musicBgFeedback) {
        musicBgFeedback.textContent = "已保存，播放音乐时生效";
        musicBgFeedback.className = "settings-feedback";
        setTimeout(() => { musicBgFeedback.textContent = ""; }, 2600);
      }
    });
  }
  if (musicWallpaperInput) {
    musicWallpaperInput.addEventListener("change", () => {
      const file = musicWallpaperInput.files?.[0];
      if (!file) return;
      if (file.size > 4 * 1024 * 1024) {
        if (musicBgFeedback) {
          musicBgFeedback.textContent = "图片过大（>4MB），请换一张";
          musicBgFeedback.className = "settings-feedback error";
        }
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        setMusicWallpaper(String(reader.result || ""));
        if (musicBgFeedback) {
          musicBgFeedback.textContent = "壁纸已保存";
          musicBgFeedback.className = "settings-feedback";
          setTimeout(() => { musicBgFeedback.textContent = ""; }, 2600);
        }
      };
      reader.readAsDataURL(file);
    });
  }

  async function openSettings(tab = null) {
    const requestId = ++settingsOpenRequestId;
    // 若上次关闭的退场动画还没结束，先取消并直接回到打开态
    if (settingsCloseTimer) { clearTimeout(settingsCloseTimer); settingsCloseTimer = null; }
    overlay.classList.remove("closing");
    const contentEl = overlay.querySelector(".settings-content");
    if (contentEl) delete contentEl.dataset.dir;
    overlay.hidden = false;
    refreshAutosaveStatus();
    // 【修复：设置打开偶发卡住/内容不全】此前 flushPendingAutosaves() 只要有一次
    // 自动保存失败（saved.some(!result)）就 return，导致 overlay 已显示但 loadSettings
    // 等填充逻辑没跑——界面空壳、按钮失灵；过一会保存成功再点又好了。
    // 保存结果只用于刷新状态提示，绝不阻断界面加载。
    const saved = await flushPendingAutosaves();
    if (overlay.hidden || requestId !== settingsOpenRequestId) return;
    if (Array.isArray(saved) && saved.some(result => !result)) {
      try { refreshAutosaveStatus?.(); } catch (_) {}
    }
    loadSettings();
    loadVoiceSettings();
    if (tab) {
      overlay.querySelectorAll(".settings-nav-item").forEach(b => {
        b.classList.toggle("active", b.dataset.tab === tab);
      });
      overlay.querySelectorAll(".settings-tab").forEach(t => {
        t.classList.toggle("active", t.dataset.tab === tab);
      });
      if (tab === "social") loadSocialSettings();
      if (tab === "mcp") { loadMcpSettings(); loadSettings(); }
      if (tab === "mijia") loadMijiaStatus();
      if (tab === "advanced") {
        loadHeartbeatSettings();
        loadMapSettings();
      }
      if (tab === "update") loadUpdateSettings();
    }
  }

  function closeSettings() {
    if (overlay.hidden || overlay.classList.contains("closing")) return;
    setMcpDirty(false); // 关闭设置即放弃未保存的 MCP 草稿
    settingsOpenRequestId += 1;
    void flushPendingAutosaves();
    updateSecretVisibility(mapKeyInput, mapKeyToggle, false, "Web 端 Key");
    updateSecretVisibility(mapSecurityInput, mapSecurityToggle, false, "安全密钥");
    const finish = () => {
      settingsCloseTimer = null;
      overlay.hidden = true;
      overlay.classList.remove("closing");
    };
    // 先播放退场动画（200ms），再真正隐藏；减少动效偏好下直接隐藏
    const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) {
      finish();
      return;
    }
    overlay.classList.add("closing");
    if (settingsCloseTimer) clearTimeout(settingsCloseTimer);
    settingsCloseTimer = setTimeout(finish, 210);
  }

  // 暴露给 chat.js 的斜杠命令使用
  setOpenSettings(openSettings);

  settingsBtn.addEventListener("click", () => openSettings());
  closeBtn.addEventListener("click", closeSettings);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) closeSettings(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !overlay.hidden) closeSettings(); });

  if (providerSelect) {
    providerSelect.addEventListener("change", () => {
      applyCustomProviderUI(providerSelect.value);
      llmAutosave.schedule({ immediate: true });
      void refreshProviderModels();
    });
  }

  refreshModelsBtn?.addEventListener("click", () => {
    void refreshProviderModels({ forceRefresh: true });
  });

  if (modelSelect) {
    modelSelect.addEventListener("change", () => {
      syncOfficialCustomModelRow();
      llmAutosave.schedule({ immediate: true });
    });
  }

  apiFormatSelect?.addEventListener("change", () => {
    syncCustomReasoningControlUI();
    llmAutosave.schedule({ immediate: true });
  });

  customReasoningSelect?.addEventListener("change", () => {
    llmAutosave.schedule({ immediate: true });
  });
  // A different endpoint/model has not yet been verified to support this field.
  for (const id of ["settings-custom-baseurl", "settings-custom-model"]) {
    for (const event of ["input", "change"]) {
      document.getElementById(id)?.addEventListener(event, () => {
        if (customReasoningSelect) customReasoningSelect.value = "omit";
      });
    }
  }

  const agentNameAutosave = createSettingsAutosave(async () => {
    const nextName = agentNameInput?.value?.trim() || "";
    if (nextName.length > 32) {
      throw new Error("AI 名字不能超过 32 个字符");
    }
    if (nextName && !agentNameRe.test(nextName)) {
      throw new Error("AI 名字只允许中文、英文字母、数字、空格、下划线、短横线");
    }
    const res = await fetch(`${API}/settings/agent-name`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agentName: nextName }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "AI 名字保存失败");
    const savedName = data.agent_name || defaultAgentName;
    if (agentNameInput?.value.trim() === nextName) agentNameInput.value = savedName;
    setAgentName(savedName);
    return { message: "AI 名字已自动保存" };
  }, { feedback: agentNameFeedback });
  bindDebouncedAutosave([agentNameInput], agentNameAutosave);
  agentNameInput?.addEventListener("keydown", event => {
    if (event.key === "Enter") agentNameAutosave.schedule({ immediate: true });
  });

  llmKeyToggle?.addEventListener("click", () => {
    setLlmKeyVisible(!llmKeyVisible);
  });

  const llmAutosave = createSettingsAutosave(async () => {
    const provider = providerSelect?.value || "auto";
    const apiKey = llmKeyInput.value.trim();
    const selectedCfg = cachedProviders?.[provider] || {};
    const body = { provider, apiFormat: apiFormatSelect?.value || "responses" };
    if (provider === "custom") {
      body.baseURL = document.getElementById("settings-custom-baseurl")?.value?.trim();
      body.model = document.getElementById("settings-custom-model")?.value?.trim();
      body.reasoningControl = customReasoningSelect?.value || "omit";
      if (!body.baseURL || !body.model) {
        return { skipped: true, message: "补全 Base URL 和模型名称后会自动保存" };
      }
      if (apiKey !== (selectedCfg.apiKey || "")) body.apiKey = apiKey || "none";
    } else if (provider === "auto") {
      if (!apiKey) {
        return { skipped: true, message: "输入 API Key 后会自动识别并保存" };
      }
      body.apiKey = apiKey;
    } else {
      if (modelSelect.value === CUSTOM_MODEL_VALUE) {
        body.model = officialCustomModelInput?.value?.trim();
        if (!body.model) {
          return { skipped: true, message: "输入模型名称后会自动保存" };
        }
      } else {
        body.model = modelSelect.value;
      }
      if (apiKey && apiKey !== (selectedCfg.apiKey || "")) body.apiKey = apiKey;
    }

    const res = await fetch(`${API}/settings/model`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "LLM 配置保存失败");
    cachedLlm = {
      ...(cachedLlm || {}),
      ...data,
      provider: data.provider || provider,
      model: data.model || body.model || cachedLlm?.model,
      baseURL: data.baseURL || body.baseURL || cachedLlm?.baseURL,
      apiFormat: data.apiFormat || body.apiFormat,
      reasoningControl: data.reasoningControl || (provider === "custom" ? body.reasoningControl : "omit"),
      apiKey: body.apiKey ?? (apiKey || selectedCfg.apiKey || ""),
      activated: true,
    };
    const savedProvider = cachedLlm.provider;
    if (cachedProviders?.[savedProvider]) {
      cachedProviders[savedProvider] = {
        ...cachedProviders[savedProvider],
        model: cachedLlm.model,
        baseURL: cachedLlm.baseURL,
        apiFormat: cachedLlm.apiFormat,
        reasoningControl: cachedLlm.reasoningControl,
        apiKey: cachedLlm.apiKey,
      };
    }
    refreshConfigSummary({ llm: cachedLlm, minimax: cachedMinimax });
    syncThinkingApiFormatUI();
    if (provider !== "auto" && provider !== "custom") void refreshProviderModels();
    return { message: "LLM 配置已自动保存" };
  }, { feedback: llmFeedback });

  bindDebouncedAutosave([
    llmKeyInput,
    officialCustomModelInput,
    document.getElementById("settings-custom-baseurl"),
    document.getElementById("settings-custom-model"),
  ], llmAutosave);

  const minimaxAutosave = createSettingsAutosave(async () => {
    const apiKey = minimaxKeyInput.value.trim();
    if (!apiKey) return { skipped: true, message: "" };
    const res = await fetch(`${API}/settings/minimax`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey }),
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || "MiniMax API Key 保存失败");
    if (minimaxKeyInput.value.trim() === apiKey) minimaxKeyInput.value = "";
    cachedMinimax = { configured: true };
    if (cachedLlm) refreshConfigSummary({ llm: cachedLlm, minimax: cachedMinimax });
    return { message: "MiniMax API Key 已自动保存" };
  }, { feedback: minimaxFeedback });
  bindDebouncedAutosave([minimaxKeyInput], minimaxAutosave);

  const clawbotConnectBtn = document.getElementById("clawbot-connect-btn");
  const clawbotLogoutBtn  = document.getElementById("clawbot-logout-btn");
  const clawbotQrArea     = document.getElementById("clawbot-qr-area");
  const clawbotQrImg      = document.getElementById("clawbot-qr-img");
  const clawbotQrHint     = document.getElementById("clawbot-qr-hint");
  const clawbotFeedback   = document.getElementById("clawbot-feedback");
  const clawbotStatus     = document.getElementById("social-status-clawbot");
  let clawbotPollTimer    = null;

  function setClawbotStatus(text, ok) {
    if (!clawbotStatus) return;
    clawbotStatus.textContent = ok ? `● ${text}` : `○ ${text}`;
    clawbotStatus.className = `settings-platform-status ${ok ? "ok" : "miss"}`;
  }

  function stopClawbotPoll() {
    if (clawbotPollTimer) { clearInterval(clawbotPollTimer); clawbotPollTimer = null; }
  }

  async function pollClawbotQR() {
    try {
      const data = await fetch(`${API}/social/wechat-clawbot/qr`).then(r => r.json());
      if (data.status === "connected") {
        stopClawbotPoll();
        if (clawbotQrArea) clawbotQrArea.style.display = "none";
        setClawbotStatus("已连接", true);
        if (clawbotFeedback) showFeedback(clawbotFeedback, "微信绑定成功！");
        loadSocialSettings();
      } else if (data.status === "qr_ready" && data.qr_url) {
        if (clawbotQrImg) clawbotQrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(data.qr_url)}`;
        if (clawbotQrArea) clawbotQrArea.style.display = "block";
        if (clawbotQrHint) clawbotQrHint.textContent = "等待扫码…";
        setClawbotStatus("等待扫码", false);
      } else if (data.status === "qr_pending") {
        if (clawbotQrHint) clawbotQrHint.textContent = "正在生成二维码…";
      } else if (data.status === "error") {
        stopClawbotPoll();
        if (clawbotQrArea) clawbotQrArea.style.display = "none";
        setClawbotStatus("连接失败", false);
        if (clawbotFeedback) showFeedback(clawbotFeedback, data.error || "连接失败", true);
      }
    } catch {}
  }

  if (clawbotConnectBtn) {
    pollClawbotQR();
  }

  clawbotConnectBtn?.addEventListener("click", async () => {
    if (clawbotQrArea) clawbotQrArea.style.display = "none";
    setClawbotStatus("启动中…", false);
    stopClawbotPoll();
    try {
      await fetch(`${API}/settings/social`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ _clawbot_connect: "1" }),
      });
    } catch {}
    await pollClawbotQR();
    clawbotPollTimer = setInterval(pollClawbotQR, 2000);
  });

  clawbotLogoutBtn?.addEventListener("click", async () => {
    stopClawbotPoll();
    if (clawbotQrArea) clawbotQrArea.style.display = "none";
    try {
      await fetch(`${API}/social/wechat-clawbot/logout`, { method: "POST" });
      setClawbotStatus("已断开", false);
      showFeedback(clawbotFeedback, "微信已断开");
    } catch {
      showFeedback(clawbotFeedback, "请求失败", true);
    }
  });

  window.addEventListener("ella:social_status", (e) => {
    const d = e.detail;
    if (d?.platform !== "wechat-clawbot") return;
    if (d.status === "connected") {
      stopClawbotPoll();
      if (clawbotQrArea) clawbotQrArea.style.display = "none";
      setClawbotStatus("已连接", true);
    } else if (d.status === "qr_ready") {
      if (!clawbotPollTimer) clawbotPollTimer = setInterval(pollClawbotQR, 2000);
      pollClawbotQR();
    } else if (d.status === "session_expired") {
      stopClawbotPoll();
      setClawbotStatus("会话已过期 — 请重新扫码", false);
    } else if (d.status === "idle") {
      setClawbotStatus("未连接", false);
    }
  });

  const settingsCheckUpdateBtn     = document.getElementById("settings-check-update-btn");
  const settingsDownloadUpdateBtn  = document.getElementById("settings-download-update-btn");
  const settingsInstallUpdateBtn   = document.getElementById("settings-install-update-btn");
  const settingsIgnoreUpdateBtn    = document.getElementById("settings-ignore-update-btn");
  const settingsUpdateStatusEl     = document.getElementById("settings-update-status");
  const settingsUpdateFeedback     = document.getElementById("settings-update-feedback");
  const settingsCurrentVersion     = document.getElementById("settings-current-version");
  const settingsSuppressToggle     = document.getElementById("settings-suppress-updates");
  const settingsIgnoredSection     = document.getElementById("settings-ignored-section");
  const settingsIgnoredVersionEl   = document.getElementById("settings-ignored-version-val");
  const settingsClearIgnoredBtn    = document.getElementById("settings-clear-ignored-btn");

  let pendingUpdateVersion = null;
  let pendingReleaseUrl = null;
  let latestReleaseUrl = "https://github.com/David-chinese-wei/Ella/releases/latest";
  let removeUpdaterListener = null;

  function formatDisplayVersion(ver) {
    return ver === "1.0.0" ? "1.0.00" : (ver || "");
  }

  function setUpdateStatusText(text, state = "idle") {
    if (!settingsUpdateStatusEl) return;
    settingsUpdateStatusEl.textContent = text;
    settingsUpdateStatusEl.dataset.state = state;
  }

  function setUpdateFeedback(text, isError = false) {
    if (!settingsUpdateFeedback) return;
    settingsUpdateFeedback.textContent = text || "";
    settingsUpdateFeedback.className = isError ? "settings-feedback error" : "settings-feedback";
  }

  function showUpdateButtons({ check = true, checkDisabled = false, checkLabel = t("update.check"), download = false, install = false, ignore = false } = {}) {
    if (settingsCheckUpdateBtn) {
      settingsCheckUpdateBtn.classList.toggle("hidden", !check);
      settingsCheckUpdateBtn.disabled = checkDisabled;
      settingsCheckUpdateBtn.textContent = checkLabel;
    }
    settingsDownloadUpdateBtn?.classList.toggle("hidden", !download);
    settingsInstallUpdateBtn?.classList.toggle("hidden", !install);
    settingsIgnoreUpdateBtn?.classList.toggle("hidden", !ignore);
  }

  function syncUpdateSettings() {
    const ignored = localStorage.getItem(IGNORED_VERSION_KEY) || null;
    const suppressed = localStorage.getItem(SUPPRESS_UPDATES_KEY) === "true";
    if (settingsSuppressToggle) settingsSuppressToggle.checked = suppressed;
    if (settingsIgnoredSection) settingsIgnoredSection.style.display = ignored ? "" : "none";
    if (settingsIgnoredVersionEl && ignored) settingsIgnoredVersionEl.textContent = ignored;
  }

  async function loadUpdateSettings() {
    syncUpdateSettings();
    const bridge = window.ella;
    if (!bridge?.isElectron) {
      if (settingsCurrentVersion) settingsCurrentVersion.textContent = "仅桌面端可用";
      if (settingsCheckUpdateBtn) settingsCheckUpdateBtn.disabled = true;
      setUpdateStatusText("仅桌面端可用", "muted");
      return;
    }
    try {
      const ver = await bridge.getVersion?.();
      if (settingsCurrentVersion && ver) settingsCurrentVersion.textContent = formatDisplayVersion(ver);
    } catch {}

    removeUpdaterListener = bridge.onUpdaterStatus?.((payload = {}) => {
      const stage = payload.stage || "idle";
      const ver = payload.version || "";
      if (payload.releaseUrl) latestReleaseUrl = payload.releaseUrl;

      switch (stage) {
        case "checking":
          setUpdateStatusText("正在检查 GitHub 更新…", "checking");
          showUpdateButtons({ checkDisabled: true, checkLabel: "检查中…" });
          break;
        case "available":
          pendingUpdateVersion = ver;
          pendingReleaseUrl = payload.releaseUrl || latestReleaseUrl;
          setUpdateStatusText(`发现新版本 ${ver}（非强制更新）`, "available");
          showUpdateButtons({ check: false, download: true, ignore: true });
          break;
        case "up-to-date":
          setUpdateStatusText(`当前已是最新版本（${formatDisplayVersion(payload.currentVersion) || ver || "1.0.00"}）`, "idle");
          showUpdateButtons({ checkLabel: "检查更新" });
          break;
        case "error":
          setUpdateStatusText(t("format.updateFailed", { error: payload.message || t("dynamic.tryLater") }), "error");
          showUpdateButtons({ checkLabel: "重试" });
          break;
        case "unavailable":
          setUpdateStatusText("更新配置不可用", "muted");
          showUpdateButtons({ checkLabel: "重试" });
          break;
        case "dev":
          setUpdateStatusText("开发模式不检查更新", "muted");
          showUpdateButtons({ checkDisabled: true, checkLabel: "开发模式" });
          break;
        default:
          showUpdateButtons({});
          break;
      }
    }) || null;
  }

  window.addEventListener("beforeunload", () => {
    if (typeof removeUpdaterListener === "function") {
      removeUpdaterListener();
      removeUpdaterListener = null;
    }
  });

  settingsSuppressToggle?.addEventListener("change", () => {
    localStorage.setItem(SUPPRESS_UPDATES_KEY, settingsSuppressToggle.checked ? "true" : "false");
    syncUpdateSettings();
    localPreferenceAutosave.schedule({ immediate: true });
  });

  settingsClearIgnoredBtn?.addEventListener("click", () => {
    localStorage.removeItem(IGNORED_VERSION_KEY);
    syncUpdateSettings();
  });

  settingsCheckUpdateBtn?.addEventListener("click", async () => {
    const bridge = window.ella;
    if (!bridge?.isElectron) return;
    setUpdateStatusText("正在检查更新…", "checking");
    setUpdateFeedback("");
    showUpdateButtons({ checkDisabled: true, checkLabel: "检查中…" });
    try {
      const result = await bridge.checkForUpdates?.();
      if (result?.ok === false && result?.message) {
        setUpdateStatusText(t("format.updateFailed", { error: result.message }), "error");
        showUpdateButtons({ checkLabel: "重试" });
      } else if (result?.ok) {
        latestReleaseUrl = result.releaseUrl || latestReleaseUrl;
        if (result.updateAvailable) {
          pendingUpdateVersion = result.latestVersion;
          pendingReleaseUrl = result.releaseUrl || latestReleaseUrl;
          setUpdateStatusText(`发现新版本 ${result.latestVersion}（非强制更新）`, "available");
          showUpdateButtons({ check: false, download: true, ignore: true });
        } else {
          setUpdateStatusText(`当前已是最新版本（${formatDisplayVersion(result.currentVersion) || "1.0.00"}）`, "idle");
          showUpdateButtons({ checkLabel: "检查更新" });
        }
      }
    } catch (err) {
      setUpdateStatusText(t("format.updateFailed", { error: err?.message || t("dynamic.tryLater") }), "error");
      showUpdateButtons({ checkLabel: "重试" });
    }
  });

  settingsDownloadUpdateBtn?.addEventListener("click", async () => {
    const bridge = window.ella;
    if (!bridge?.isElectron) return;
    const url = pendingReleaseUrl || latestReleaseUrl;
    try {
      const res = await bridge.openReleasePage?.(url);
      if (res?.ok === false) throw new Error(res.message || "打开发布页失败");
      setUpdateStatusText("已打开 GitHub 发布页，可自行选择对应平台安装包", "muted");
    } catch (err) {
      setUpdateStatusText(t("format.downloadFailed", { error: err?.message || t("dynamic.tryLater") }), "error");
    }
  });

  settingsInstallUpdateBtn?.addEventListener("click", () => {
    window.ella?.openReleasePage?.(pendingReleaseUrl || latestReleaseUrl);
  });

  settingsIgnoreUpdateBtn?.addEventListener("click", () => {
    if (pendingUpdateVersion) {
      localStorage.setItem(IGNORED_VERSION_KEY, pendingUpdateVersion);
      syncUpdateSettings();
    }
    setUpdateStatusText("已忽略此版本", "muted");
    showUpdateButtons({ checkLabel: "检查更新" });
  });

  // 输入框权限选择器：启动即同步当前权限模式，点击直接切换并立即生效
  // 菜单挂到 body 避免被对话区的 overflow/backdrop-filter 裁剪
  if (permissionMenu && permissionMenu.parentElement !== document.body) {
    document.body.appendChild(permissionMenu);
  }
  function positionPermissionMenu() {
    if (!permissionMenu || !permissionBtn) return;
    const r = permissionBtn.getBoundingClientRect();
    const width = permissionMenu.offsetWidth || 248;
    const height = permissionMenu.offsetHeight || 180;
    permissionMenu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`;
    permissionMenu.style.top = `${Math.max(8, r.top - height - 10)}px`;
  }
  syncPermissionModeUI("full");
  void loadSecuritySettings();
  permissionBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    if (!permissionMenu) return;
    const open = permissionMenu.hidden;
    permissionMenu.hidden = !open;
    if (open) positionPermissionMenu();
    permissionBtn.setAttribute("aria-expanded", open ? "true" : "false");
  });
  window.addEventListener("resize", () => {
    if (permissionMenu && !permissionMenu.hidden) positionPermissionMenu();
  });
  document.addEventListener("click", (event) => {
    if (permissionMenu && !permissionMenu.hidden
      && !permissionMenu.contains(event.target) && !permissionBtn?.contains(event.target)) {
      permissionMenu.hidden = true;
      permissionBtn?.setAttribute("aria-expanded", "false");
    }
  });
  permissionMenu?.querySelectorAll("button[data-perm]").forEach(btn => {
    btn.addEventListener("click", async () => {
      const mode = btn.dataset.perm;
      permissionMenu.hidden = true;
      permissionBtn?.setAttribute("aria-expanded", "false");
      syncPermissionModeUI(mode);
      try {
        const res = await fetch(`${API}/settings/security`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ permissionMode: mode }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || "保存失败");
        syncPermissionModeUI(data.security?.permissionMode || mode);
        showFeedback(securityFeedback, `已切换为${PERMISSION_LABELS[mode]} · 立即生效`);
      } catch (err) {
        void loadSecuritySettings();
        showFeedback(securityFeedback, `权限切换失败：${err?.message || err}`, true);
      }
    });
  });
})();
}
