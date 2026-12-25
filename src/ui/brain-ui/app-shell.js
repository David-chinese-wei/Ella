import { createHotspotPanel } from './hotspot-panel.js';
import { createWorldcupPanel } from './worldcup-panel.js';
import { createTyphoonPanel } from './typhoon-panel.js';
import { createDocPanel } from './doc-panel.js';
import { createKnowledgePanel } from './knowledge-panel.js';

const createAppTitlebar = () => `
<header class="app-titlebar" aria-label="Window drag area">
  <span class="app-titlebar-brand" aria-hidden="true">
    <span class="app-titlebar-mark"></span>
    <span class="app-titlebar-name">Ella</span>
  </span>
</header>
`;

const createGraphStage = () => `
<div class="grid-overlay"></div>
<svg id="graph" aria-label="Ella 记忆节点图"></svg>
`;

const createPrimaryPanel = () => `
<aside id="panel-l1" class="panel">
  <header class="panel-identity">
    <div class="brand-mark"></div>
    <div class="brand-copy">
      <div class="eyebrow">认知界面</div>
      <div class="brand-title" id="agent-brand-name">Ella AI Agent</div>
    </div>
    <button class="voice-btn" id="voice-btn" title="麦克风 开/关" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/></svg></button>
    <button class="video-btn" id="video-btn" title="视频模式 (V)" type="button" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 11 5-3v8l-5-3z"/></svg></button>
    <button class="music-btn" id="music-btn" title="音乐模式 (M)" type="button" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg></button>
    <button class="orb-chat-btn" id="orb-chat-btn" title="打开粒子云对话窗口" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg></button>
    <button class="computer-control-btn" id="computer-control-btn" title="电脑控制：让 Ella 接管键鼠操作电脑" type="button"><span class="cc-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg></span><span class="cc-label">电脑控制</span></button>
    <button class="settings-btn" id="settings-btn" title="设置" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.55V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1.03-1.55V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.01a1.7 1.7 0 0 0 1.55 1.03H21a2 2 0 1 1 0 4h-.09A1.7 1.7 0 0 0 19.4 15z"/></svg></button>
  </header>

  <!-- 工作空间切换器：每个空间是独立任务，有独立上下文与工作目录 -->
  <button class="workspace-chip" id="workspace-chip" type="button" title="切换工作空间 / 管理任务">
    <span class="workspace-chip-dot"></span>
    <span class="workspace-chip-name" id="workspace-chip-name">默认空间</span>
    <span class="workspace-chip-caret">▾</span>
  </button>
  <div class="workspace-popover" id="workspace-popover" hidden></div>

  <!-- 回归白龙马原版排布：默认隐藏贾维斯粒子云卡片，左栏恢复原版思考流/心跳/行动日志。
       如需恢复粒子云，移除下面的 hidden 即可（DOM 与桥接逻辑均保留）。 -->
  <section class="jarvis-orb-card" id="jarvis-orb-card" aria-label="粒子云" hidden>
    <div class="jarvis-orb-head">
      <span class="jarvis-orb-title">粒子云 · JARVIS</span>
      <span class="jarvis-orb-tools">
        <button type="button" id="orb-persona-btn" class="jarvis-orb-btn" title="切换人格 Ella / 贾维斯">Ella</button>
        <button type="button" id="orb-collapse-btn" class="jarvis-orb-btn" title="收起/展开粒子云">▾</button>
      </span>
    </div>
    <div class="jarvis-orb-stage" id="jarvis-orb-stage">
      <iframe id="jarvis-orb-frame" src="/src/ui/jarvis-orb/orb.html?embed=1" title="贾维斯粒子云" allow="fullscreen" scrolling="no"></iframe>
    </div>
  </section>

  <!-- 语音球置顶：语言球是左栏的第一视觉焦点，紧随品牌栏下方。
       其下依次是「用户消息处理器」标题、AI 活动状态、图例与消息记录流。 -->
  ${createVoicePanel()}

  <div class="stream-meta">
    <div>
      <div class="stream-title-text">用户消息处理器</div>
      <!-- <div class="stream-subtitle">user message · react</div> -->
    </div>
    <span class="pill" id="pill-l1">实时</span>
  </div>

  <!-- AI 当前正在做什么：纯派生展示，从 tool_call 事件流自动归类，AI 不需要做任何额外动作。
       北极星：通信问题靠界面侧派生可视化解决，不逼 AI 学人开口。 -->
  <div class="ai-activity" id="ai-activity">
    <span class="ai-activity-dot" id="ai-activity-dot"></span>
    <span class="ai-activity-label" id="ai-activity-label">空闲</span>
    <span class="ai-activity-detail" id="ai-activity-detail"></span>
  </div>

  <div class="legend" id="legend"></div>

  <div class="stream" tabindex="0" aria-label="用户消息处理记录">
    <div class="stream-inner" id="si-l1"></div>
  </div>

  <div class="panel-actions">
    <button class="reset-view" id="reset-view-btn" type="button">重置节点图</button>

    <section class="physics-control" id="physics-control">
      <button class="physics-toggle" id="physics-toggle" type="button" aria-expanded="false">
        <span class="physics-toggle-label">图谱调节</span>
        <span class="physics-toggle-icon">▾</span>
      </button>
      <div class="physics-panel" id="physics-panel">
        <div class="physics-panel-inner">
          <div class="physics-field">
            <div class="physics-field-head">
              <label class="physics-field-label" for="gravity-slider">引力</label>
              <span class="physics-field-value" id="gravity-value">1.00x</span>
            </div>
            <input class="physics-slider" id="gravity-slider" type="range" min="0" max="5" step="0.02" value="2">
          </div>
          <div class="physics-field">
            <div class="physics-field-head">
              <label class="physics-field-label" for="repulsion-slider">斥力</label>
              <span class="physics-field-value" id="repulsion-value">1.00x</span>
            </div>
            <input class="physics-slider" id="repulsion-slider" type="range" min="0" max="5" step="0.02" value="2">
          </div>
          <div class="physics-field">
            <div class="physics-field-head">
              <label class="physics-field-label" for="node-size-slider">节点大小</label>
              <span class="physics-field-value" id="node-size-value">1.00x</span>
            </div>
            <input class="physics-slider" id="node-size-slider" type="range" min="0" max="5" step="0.02" value="2">
          </div>
        </div>
      </div>
    </section>
  </div>
</aside>
`;

const createSecondaryPanel = () => `
<aside id="panel-l2" class="panel">
  <!-- 专注帧 UI 已隐藏（后端 focus stack 仍在工作，给 LLM 注入上下文）。
       要恢复观察面板时把对应 HTML 还原即可——app.js 渲染逻辑保留着，靠 getElementById 返回 null 自动 no-op。 -->

  <div class="l2-dashboard" id="l2-dashboard">
    ${createMusicPanel()}
    <section class="l2-module heartbeat-monitor" data-l2-module="heartbeat" data-l2-label="意识心跳" aria-labelledby="heartbeat-monitor-title">
      <header class="panel-stats heartbeat-stats">
        <div class="stat">
          <span class="stat-label">状态</span>
          <div class="stat-value live" id="conn-state"><span class="live-dot"></span>Token流</div>
        </div>
        <div class="stat">
          <span class="stat-label">节点</span>
          <div class="stat-value" id="node-count">0</div>
        </div>
        <div class="stat">
          <span class="stat-label">连线</span>
          <div class="stat-value" id="link-count">0</div>
        </div>
        <div class="stat">
          <span class="stat-label">tok/s</span>
          <div class="stat-value" id="tok-rate">—</div>
        </div>
        <div class="stat" id="mem-recall-stat" title="近 1 小时记忆召回次数 / 平均拉取条数。点击查看明细">
          <span class="stat-label">召回/h</span>
          <div class="stat-value" id="mem-recall-rate">—</div>
        </div>
        <div class="stat" id="mem-extract-stat" title="近 1 小时记忆抽取次数 / 平均写入条数。点击查看明细">
          <span class="stat-label">抽取/h</span>
          <div class="stat-value" id="mem-extract-rate">—</div>
        </div>
      </header>
      <div class="l2-module-head">
        <div>
          <div class="l2-module-kicker">HEARTBEAT</div>
          <h2 class="l2-module-title" id="heartbeat-monitor-title">意识心跳</h2>
        </div>
        <span class="heartbeat-state" id="heartbeat-state" data-state="waiting">
          <span class="heartbeat-state-dot"></span>
          <span id="heartbeat-state-label">等待连接</span>
        </span>
      </div>
      <div class="heartbeat-chart" id="heartbeat-chart" role="img" aria-label="意识心跳实时波形">
        <svg viewBox="0 0 320 72" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="heartbeat-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="var(--warm)" stop-opacity="0.24"></stop>
              <stop offset="100%" stop-color="var(--warm)" stop-opacity="0"></stop>
            </linearGradient>
          </defs>
          <path class="heartbeat-gridline" d="M0 36 H320"></path>
          <path class="heartbeat-area" id="heartbeat-area"></path>
          <path class="heartbeat-wave" id="heartbeat-wave"></path>
        </svg>
        <span class="heartbeat-sweep" aria-hidden="true"></span>
      </div>
      <div class="heartbeat-facts">
        <span><b id="heartbeat-count">0</b> 次心跳</span>
        <span id="heartbeat-last">等待首次 Tick</span>
      </div>
    </section>

    <section class="l2-module action-log-module" data-l2-module="actionlog" data-l2-label="行动日志" aria-labelledby="action-log-title">
      <div class="action-log-surface" id="action-log-surface">
        <div class="l2-module-head compact">
          <div>
            <div class="l2-module-kicker">ACTION LOG</div>
            <h2 class="l2-module-title" id="action-log-title">行动日志</h2>
          </div>
        </div>
        <div class="action-log-feed" id="action-log-feed" tabindex="0" aria-label="行动日志">
          <div class="command-runs" id="command-runs" aria-live="polite" aria-label="实时命令状态" hidden></div>
          <div class="action-log" id="action-log" aria-live="polite">
            <div class="action-log-empty" id="action-log-empty">Agent 最近执行的文件、命令和工具动作会显示在这里</div>
          </div>
        </div>
      </div>

    </section>

    <section class="l2-module cognition-module" data-l2-module="cognition" data-l2-label="思考与工具" aria-labelledby="cognition-title">
      <div class="cognition-surface" id="cognition-surface">
        <div class="l2-module-head compact cognition-head">
          <div>
            <div class="l2-module-kicker">LIVE COGNITION</div>
            <h2 class="l2-module-title" id="cognition-title">思考与工具</h2>
          </div>
          <div class="cognition-state-group">
            <span class="l3-state" id="l3-state" data-state="idle">L3 待命</span>
            <span class="cognition-state" id="cognition-state" data-state="idle">空闲</span>
          </div>
        </div>
        <div class="stream cognition-stream" tabindex="0" aria-label="思考与工具记录">
          <div class="stream-inner" id="si-l2">
            <div class="cognition-empty" id="cognition-empty">心跳触发后，这里会实时显示思考与工具调用</div>
          </div>
        </div>
      </div>
    </section>
  </div>
</aside>
`;

// 拖拽遮罩放在 app-viewport 之外（body 直接子节点），避免被 .console 的
// backdrop-filter 包含块与 overflow:hidden 裁剪（BUG-3）。
const createChatDropOverlay = () => `
<div class="chat-drop-overlay" id="chat-drop-overlay" hidden aria-hidden="true">
  <div class="chat-drop-overlay-card">
    <span class="chat-drop-overlay-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span>
    <strong>松开以加入聊天记录</strong>
    <small>文件会等待你接下来的文字或语音指令</small>
  </div>
</div>
`;

const createConsole = () => `
<section class="console" id="chat-area">
  <div class="compact-voice-strip" id="compact-voice-strip" aria-live="polite">
    <span class="compact-voice-indicator" aria-hidden="true"></span>
    <span class="compact-voice-label">语音识别</span>
    <span class="compact-voice-transcript" id="compact-voice-transcript">按住空格键开始说话</span>
  </div>
  <div id="chat-history">
    <button
      class="chat-pin-button"
      id="chat-pin-button"
      type="button"
      aria-label="钉住聊天窗口"
      aria-pressed="false"
      title="钉住聊天窗口"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 17v5M5 17h14M6 3h12l-2 7v3l2 2H6l2-2v-3z"></path>
      </svg>
    </button>
    <div id="chat-messages"></div>
  </div>
  <div id="paste-attachments" class="paste-attachments" hidden></div>
  <div id="input-row">
    <div id="slash-menu" class="slash-menu" role="listbox" aria-label="命令" hidden></div>
    <button id="attach-btn" class="attach-btn" type="button" title="添加图片或文件" aria-label="添加图片或文件"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>
    <div class="permission-picker" id="permission-picker">
      <button class="permission-btn" id="permission-btn" type="button" title="Agent 权限模式" aria-haspopup="true" aria-expanded="false">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4.5 6v5.5c0 4.6 3.1 8.2 7.5 9.5 4.4-1.3 7.5-4.9 7.5-9.5V6L12 3z"/><path d="m9 12 2 2 4-4"/></svg>
        <span id="permission-label">完全访问</span>
        <svg class="permission-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
      </button>
      <div class="permission-menu" id="permission-menu" hidden>
        <div class="permission-menu-title">Agent 权限</div>
        <button type="button" data-perm="full"><b>完全访问</b><small>允许命令、文件与工具全部操作（默认）</small></button>
        <button type="button" data-perm="default"><b>默认权限</b><small>按安全策略逐项检查</small></button>
        <button type="button" data-perm="plan"><b>只读规划</b><small>只允许读取与回答，不执行命令或写入</small></button>
      </div>
    </div>
    <input id="attach-input" type="file" multiple hidden>
    <textarea id="msg-input" rows="1" placeholder="向 Ella 发送消息…（输入 / 调出命令，Shift+Enter 换行，可粘贴图片/文件）" autocomplete="off"></textarea>
    <button id="send-btn" type="button">发送</button>
  </div>
</section>
`;

const createThemeSwitcher = () => `
<div class="theme-switcher" id="theme-switcher">
  <div class="theme-dot active" data-t="midnight" title="Midnight Steel"></div>
  <div class="theme-dot" data-t="phosphor" title="Phosphor CRT"></div>
  <div class="theme-dot" data-t="violet" title="Violet Lab"></div>
  <div class="theme-dot" data-t="rose" title="Rose Dusk"></div>
  <div class="theme-dot" data-t="arctic" title="Arctic"></div>
  <div class="theme-dot" data-t="sand" title="Warm Sand"></div>
</div>
`;

const createTooltip = () => `
<div id="tip"></div>
`;

const createSettingsModal = () => `
<div class="settings-overlay" id="settings-overlay" hidden>
  <div class="settings-modal" role="dialog" aria-modal="true" aria-label="设置">
    <div class="settings-header">
      <span class="settings-title">设置</span>
      <span class="settings-autosave-status" id="settings-autosave-status" data-state="idle" role="status" aria-live="polite">
        <span class="settings-autosave-dot" aria-hidden="true"></span>
        <span id="settings-autosave-status-text">所有更改自动保存</span>
      </span>
      <button class="settings-close" id="settings-close" type="button" aria-label="关闭"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </div>
    <div class="settings-body">

      <!-- 侧栏导航 -->
      <nav class="settings-nav">
        <button class="settings-nav-item active" data-tab="appearance" type="button">外观</button>
        <button class="settings-nav-item" data-tab="llm" type="button">LLM 模型</button>
        <button class="settings-nav-item" data-tab="media" type="button">媒体能力</button>
        <button class="settings-nav-item" data-tab="social" type="button">社交媒体</button>
        <button class="settings-nav-item" data-tab="voice" type="button">语音对话</button>
        <button class="settings-nav-item" data-tab="computer" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>电脑控制</button>
        <button class="settings-nav-item" data-tab="mcp" type="button">MCP 工具</button>
        <button class="settings-nav-item" data-tab="mijia" type="button">米家智能家居</button>
        <button class="settings-nav-item" data-tab="security" type="button">安全沙箱</button>
        <button class="settings-nav-item" data-tab="advanced" type="button">高级功能</button>
        <button class="settings-nav-item" data-tab="update" type="button">更新</button>
        <button class="settings-nav-item" data-tab="about" type="button">关于</button>
      </nav>

      <!-- 内容区 -->
      <div class="settings-content">

        <!-- ── 外观 tab ── -->
        <div class="settings-tab active" data-tab="appearance">
          <div class="settings-section">
            <div class="settings-section-label">主题</div>
            ${createThemeSwitcher()}
          </div>
          <div class="settings-section">
            <div class="settings-section-label">人格</div>
            <div class="settings-row">
              <label class="settings-label" for="settings-persona-select">当前人格</label>
              <select class="settings-select" id="settings-persona-select">
                <option value="ella">Ella · 通用智能体</option>
                <option value="jarvis">贾维斯 · 私人助理</option>
              </select>
            </div>
            <p class="settings-hint">Ella 为默认产品人格；贾维斯为私人助理风格。切换后全界面显示名与回复风格同步更新，与左栏粒子云的「Ella/贾维斯」按钮共用同一设置。</p>
            <span class="settings-feedback" id="settings-persona-feedback"></span>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">界面语言</div>
            <div class="settings-row">
              <label class="settings-label" for="settings-ui-language">界面语言</label>
              <select class="settings-select" id="settings-ui-language">
                <option value="zh-CN">简体中文</option>
                <option value="en-US">English</option>
              </select>
            </div>
            <p class="settings-hint">更改后刷新页面生效。界面语言不会改变语音识别语言或 Agent 回复语言。</p>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">AI 名字</div>
            <div class="settings-row">
              <label class="settings-label" for="settings-agent-name">显示名</label>
              <input class="settings-input" id="settings-agent-name" type="text" maxlength="32" autocomplete="off" spellcheck="false" placeholder="Ella">
            </div>
            <div class="settings-row-action">
              <span class="settings-feedback" id="settings-agent-name-feedback"></span>
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">记忆节点图</div>
            <p class="settings-hint">开启后在背景显示记忆节点力导向图，会占用额外 CPU/GPU 资源，低配设备建议关闭。修改后需刷新页面生效。</p>
            <div class="settings-row">
              <label class="settings-label" for="settings-memory-graph-toggle">显示记忆节点图</label>
              <input id="settings-memory-graph-toggle" type="checkbox" style="width:auto;flex:none;">
              <span class="settings-feedback" id="settings-memory-graph-feedback" style="margin-left:8px;"></span>
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">音乐播放背景 · 尼莫取色 <span class="settings-test-badge">测试功能 · 可能有 bug</span></div>
            <p class="settings-hint">播放音乐时，自动从专辑封面提取主色调（尼莫取色），生成全屏液态玻璃扭曲背景（微动态、切歌自动更换），并可能用于窗口主题深浅判断。此为测试功能，可能有 bug，可随时在下方关闭；关闭后不再取色，背景与主题跟随应用设置。</p>
            <div class="settings-row">
              <label class="settings-label" for="settings-music-nimo-toggle">启用音乐尼莫取色</label>
              <input id="settings-music-nimo-toggle" type="checkbox" style="width:auto;flex:none;">
              <span class="settings-feedback" id="settings-music-nimo-feedback" style="margin-left:8px;"></span>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="settings-music-bg-mode">封面取色动态背景</label>
              <select class="settings-select" id="settings-music-bg-mode">
                <option value="auto">开启 · 封面取色扭曲背景</option>
                <option value="wallpaper">关闭 · 使用指定壁纸</option>
              </select>
            </div>
            <div class="settings-row music-bg-wallpaper-row" id="music-wallpaper-row">
              <label class="settings-label" for="settings-music-wallpaper">指定壁纸</label>
              <input type="file" id="settings-music-wallpaper" accept="image/*" style="width:auto;flex:none;font-size:12px;">
            </div>
            <span class="settings-feedback" id="settings-music-bg-feedback"></span>
          </div>
        </div>

        <!-- ── LLM 模型 tab ── -->
        <div class="settings-tab" data-tab="llm">
          <div class="settings-section">
            <div class="settings-section-label">当前状态</div>
            <div class="settings-config-row">
              <span class="settings-config-type">LLM</span>
              <span class="settings-config-info" id="settings-cfg-llm">—</span>
              <span class="settings-config-dot" id="settings-cfg-llm-dot"></span>
            </div>
          </div>
          <div class="settings-section" id="llm-model-slots-section" style="display:none;">
            <div class="settings-section-label">模型卡槽 <span class="llm-slot-hint">· 点击卡片切换模型</span></div>
            <div class="llm-model-slots" id="llm-model-slots"></div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">切换配置</div>
            <div class="settings-row">
              <label class="settings-label" for="settings-provider-select">提供商</label>
              <select class="settings-select" id="settings-provider-select">
                <option value="auto">自动识别</option>
                <option value="deepseek">DeepSeek</option>
                <option value="minimax">MiniMax</option>
                <option value="mimo">小米 MiMo</option>
                <option value="custom">自定义 API 端点</option>
              </select>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="settings-api-format">API 格式</label>
              <select class="settings-select" id="settings-api-format">
                <option value="responses">Responses API</option>
                <option value="chat-completions">Chat Completions API</option>
              </select>
            </div>
            <p class="settings-hint">选择端点支持的 API 格式。修改后会测试连接，成功后自动保存。</p>
            <div class="settings-row" id="settings-model-row">
              <label class="settings-label" for="settings-model-select">模型</label>
              <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0;">
                <select class="settings-select" id="settings-model-select" style="flex:1;min-width:0;"></select>
                <button class="settings-save-btn" id="settings-refresh-models" type="button" style="width:auto;padding:0 12px;white-space:nowrap;">刷新列表</button>
              </div>
            </div>
            <div class="settings-row-action" id="settings-model-catalog-status-row">
              <span class="settings-feedback" id="settings-model-catalog-status"></span>
            </div>
            <div class="settings-row" id="settings-official-custom-model-row" style="display:none;">
              <label class="settings-label" for="settings-official-custom-model">自定义模型名</label>
              <input class="settings-input" id="settings-official-custom-model" type="text" placeholder="如 kimi-k2.8, gpt-5.2, glm-6" autocomplete="off" spellcheck="false">
            </div>
            <!-- 自定义 API 端点字段 -->
            <div id="settings-custom-llm-section" style="display:none;">
              <div class="settings-row">
                <label class="settings-label" for="settings-custom-baseurl">Base URL</label>
                <input class="settings-input" id="settings-custom-baseurl" type="text" placeholder="如 http://localhost:11434/v1">
              </div>
              <div class="settings-row">
                <label class="settings-label" for="settings-custom-model">模型名称</label>
                <input class="settings-input" id="settings-custom-model" type="text" placeholder="如 llama3.2, qwen2.5, mistral">
              </div>
              <div class="settings-row">
                <label class="settings-label" for="settings-custom-reasoning-control">推理控制支持</label>
                <select class="settings-select" id="settings-custom-reasoning-control">
                  <option value="omit">使用端点默认设置</option>
                  <option value="effort">支持 none / high 推理强度</option>
                </select>
              </div>
              <p class="settings-hint">仅在确认当前端点和模型支持 Responses reasoning.effort 时开启。关闭高强度推理时发送 none，开启时发送 high。更换地址或模型后需重新选择。</p>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="settings-llm-key">API Key</label>
              <div class="settings-secret-wrap">
                <input class="settings-input" id="settings-llm-key" type="password" placeholder="已保存的 Key 会在这里显示" autocomplete="new-password">
                <button class="settings-secret-toggle" id="settings-llm-key-toggle" type="button" data-visible="false" aria-label="显示 API Key" title="显示 API Key"></button>
              </div>
            </div>
            <div class="settings-row-action">
              <span class="settings-feedback" id="settings-llm-feedback"></span>
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">模型温度</div>
            <p class="settings-hint">控制回复的随机性。0 = 确定性最高，1 = 正常创意，1.5 = 更随机。推荐 0.3–0.7。</p>
            <div class="settings-row">
              <label class="settings-label" for="settings-temperature">Temperature</label>
              <input type="range" id="settings-temperature" min="0" max="1.5" step="0.05" value="0.5" style="flex:1;cursor:pointer;">
              <span id="settings-temperature-val" style="min-width:2.8em;text-align:right;color:var(--ink2);font-size:13px;">0.50</span>
            </div>
            <div class="settings-row-action">
              <span class="settings-feedback" id="settings-temperature-feedback"></span>
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">推理强度 <span class="thinking-slider-hint">· 拖动调节</span></div>
            <p class="settings-hint" id="settings-thinking-hint">参考 Codex 的推理档位。低＝快速省额度，中＝默认平衡，高＝深度思考，Ultra＝最强推理（更慢更贵）。仅在当前模型和 API 格式支持推理设置时生效。</p>
            <div class="thinking-slider-card" id="thinking-slider-card">
              <div class="thinking-slider-top">
                <img class="thinking-avatar" id="thinking-avatar" src="/src/ui/brain-ui/assets/thinking/medium.webp" alt="档位形象">
                <div class="thinking-slider-meta">
                  <span class="thinking-level-name" id="thinking-level-name">中</span>
                  <span class="thinking-level-sub" id="thinking-level-sub">默认平衡</span>
                </div>
                <span class="thinking-warning" id="thinking-warning">更快消耗使用额度</span>
              </div>
              <div class="thinking-rail" id="thinking-rail" role="slider" tabindex="0"
                   aria-valuemin="0" aria-valuemax="3" aria-valuenow="1" aria-label="思考强度">
                <div class="thinking-fill" id="thinking-fill"></div>
                <span class="thinking-dot" data-i="0" style="left:0%"></span>
                <span class="thinking-dot" data-i="1" style="left:33.333%"></span>
                <span class="thinking-dot" data-i="2" style="left:66.667%"></span>
                <span class="thinking-dot" data-i="3" style="left:100%"></span>
                <div class="thinking-knob" id="thinking-knob"></div>
              </div>
              <div class="thinking-ticks">
                <span>低</span><span>中</span><span>高</span><span class="ultra-tick">Ultra</span>
              </div>
            </div>
            <span class="settings-feedback" id="settings-thinking-feedback"></span>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">上下文注入数量</div>
            <p class="settings-hint">聊天记录与工具调用分开控制。聊天消息范围 1–40 条；工具调用可设为 0，且最多为聊天消息数减 1。普通对话和 Tick 均在下一轮使用这组设置。</p>
            <div class="settings-context-values" aria-live="polite">
              <span class="settings-context-value settings-context-value-chat"><i></i>聊天消息 <strong id="settings-chat-context-limit-val">20 条</strong></span>
              <span class="settings-context-value settings-context-value-tool"><i></i>工具调用 <strong id="settings-tool-context-limit-val">5 条</strong></span>
            </div>
            <div class="settings-context-range" id="settings-context-range">
              <span class="settings-context-progress settings-context-progress-chat"></span>
              <span class="settings-context-progress settings-context-progress-tool"></span>
              <input type="range" id="settings-chat-context-limit" min="1" max="40" step="1" value="20" aria-label="聊天消息注入条数">
              <input type="range" id="settings-tool-context-limit" min="0" max="40" step="1" value="5" aria-label="工具调用注入条数">
            </div>
            <div class="settings-row-action">
              <span class="settings-feedback" id="settings-context-window-feedback"></span>
            </div>
          </div>
        </div>

        <!-- ── 媒体能力 tab ── -->
        <div class="settings-tab" data-tab="media">
          <div class="settings-section">
            <div class="settings-section-label">当前状态</div>
            <div class="settings-config-row">
              <span class="settings-config-type">媒体</span>
              <span class="settings-config-info" id="settings-cfg-media">—</span>
              <span class="settings-config-dot" id="settings-cfg-media-dot"></span>
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">MiniMax API Key</div>
            <div class="settings-row">
              <label class="settings-label" for="settings-minimax-key">API Key</label>
              <input class="settings-input" id="settings-minimax-key" type="password" placeholder="填入 MiniMax API Key…" autocomplete="new-password">
            </div>
            <div class="settings-row-action">
              <span class="settings-feedback" id="settings-minimax-feedback"></span>
            </div>
          </div>
        </div>

        <!-- ── 社交媒体 tab ── -->
        <div class="settings-tab" data-tab="social">
          <div class="settings-section">
            <div class="settings-section-label">Discord</div>
            <div class="settings-platform-status" id="social-status-discord"></div>
            <div class="settings-row">
              <label class="settings-label" for="social-discord-token">Bot Token</label>
              <input class="settings-input" id="social-discord-token" type="password" placeholder="留空保持原值不变…" autocomplete="new-password">
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">飞书</div>
            <div class="settings-platform-status" id="social-status-feishu"></div>
            <div class="settings-row">
              <label class="settings-label" for="social-feishu-appid">App ID</label>
              <input class="settings-input" id="social-feishu-appid" type="password" placeholder="留空保持原值…" autocomplete="new-password">
            </div>
            <div class="settings-row">
              <label class="settings-label" for="social-feishu-secret">App Secret</label>
              <input class="settings-input" id="social-feishu-secret" type="password" placeholder="留空保持原值…" autocomplete="new-password">
            </div>
            <div class="settings-row">
              <label class="settings-label" for="social-feishu-token">Verify Token</label>
              <input class="settings-input" id="social-feishu-token" type="password" placeholder="留空保持原值…" autocomplete="new-password">
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">微信公众号</div>
            <div class="settings-platform-status" id="social-status-wechat"></div>
            <div class="settings-row">
              <label class="settings-label" for="social-wechat-appid">App ID</label>
              <input class="settings-input" id="social-wechat-appid" type="password" placeholder="留空保持原值…" autocomplete="new-password">
            </div>
            <div class="settings-row">
              <label class="settings-label" for="social-wechat-secret">App Secret</label>
              <input class="settings-input" id="social-wechat-secret" type="password" placeholder="留空保持原值…" autocomplete="new-password">
            </div>
            <div class="settings-row">
              <label class="settings-label" for="social-wechat-token">Token</label>
              <input class="settings-input" id="social-wechat-token" type="password" placeholder="留空保持原值…" autocomplete="new-password">
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">企业微信</div>
            <div class="settings-platform-status" id="social-status-wecom"></div>
            <div class="settings-row">
              <label class="settings-label" for="social-wecom-botkey">Bot Key</label>
              <input class="settings-input" id="social-wecom-botkey" type="password" placeholder="留空保持原值…" autocomplete="new-password">
            </div>
            <div class="settings-row">
              <label class="settings-label" for="social-wecom-token">Incoming Token</label>
              <input class="settings-input" id="social-wecom-token" type="password" placeholder="留空保持原值…" autocomplete="new-password">
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">微信 ClawBot（个人微信）</div>
            <div class="settings-platform-status" id="social-status-clawbot">○ 未连接</div>
            <p class="settings-hint">点击「连接微信」后会生成二维码，用微信扫码即可绑定个人账号。凭证保存在本地，重启后无需重新扫码。</p>
            <div class="settings-row" style="gap:8px;flex-wrap:wrap;">
              <button class="settings-save-btn" id="clawbot-connect-btn" type="button" style="width:auto;padding:0 16px;">连接微信</button>
              <button class="settings-save-btn" id="clawbot-logout-btn" type="button" style="width:auto;padding:0 16px;background:var(--danger,#c0392b);">断开</button>
            </div>
            <div id="clawbot-qr-area" style="display:none;margin-top:12px;text-align:center;">
              <p class="settings-hint" style="margin-bottom:8px;">用微信扫描下方二维码：</p>
              <img id="clawbot-qr-img" src="" alt="微信二维码" style="width:200px;height:200px;border:1px solid var(--border);border-radius:4px;">
              <p class="settings-hint" style="margin-top:6px;font-size:11px;" id="clawbot-qr-hint">等待扫码…</p>
            </div>
            <span class="settings-feedback" id="clawbot-feedback"></span>
          </div>
          <div class="settings-section settings-section-action">
            <span class="settings-feedback" id="settings-social-feedback"></span>
          </div>
        </div>

        <!-- ── 语音 tab ── -->
        <div class="settings-tab" data-tab="voice">
          <div class="settings-section">
            <div class="settings-section-label">语音识别配置</div>
            <p class="settings-hint">选「本地」离线识别（开源 Whisper，中英文，需本机 Python + openai-whisper）；或选云端厂商（需 Key）。</p>
            <div class="settings-row">
              <label class="settings-label" for="voice-provider-select">识别方式</label>
              <select class="settings-select" id="voice-provider-select">
                <optgroup label="本地 · 离线开源（中英文）">
                  <option value="local">本地 Whisper（离线·免费）</option>
                </optgroup>
                <optgroup label="云端 · 需 API Key">
                  <option value="aliyun">阿里云百炼（推荐）</option>
                  <option value="volcengine">火山引擎豆包 ASR</option>
                  <option value="tencent">腾讯云 ASR</option>
                  <option value="xunfei">科大讯飞 RTASR</option>
                </optgroup>
              </select>
            </div>
            <!-- 本地 Whisper 配置 -->
            <div id="voice-cred-local" style="display:none;border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:8px 0;">
              <div class="settings-row">
                <label class="settings-label" for="voice-local-model">模型</label>
                <select class="settings-select" id="voice-local-model">
                  <option value="tiny">tiny（最快·准确率低）</option>
                  <option value="base">base（快）</option>
                  <option value="small" selected>small（均衡·推荐）</option>
                  <option value="medium">medium（较慢·准确）</option>
                  <option value="large-v3">large-v3（最准·需大显存）</option>
                </select>
              </div>
              <p class="settings-hint" style="margin:2px 0 0;">首次使用需本机安装 Python 与 openai-whisper，首次加载模型较慢；之后完全离线。支持中英文自动识别。</p>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="voice-auto-key">粘贴 Key 自动识别厂商</label>
              <input class="settings-input" type="password" id="voice-auto-key" placeholder="阿里云 / 腾讯云 / 讯飞 / 火山豆包 ASR Key">
              <span id="voice-auto-detect" style="color:var(--cool);font-size:12px;min-width:86px;text-align:right;"></span>
            </div>
            <p class="settings-hint" id="voice-config-status">正在读取主机上的语音识别配置…</p>
            <div id="voice-cred-aliyun">
              <div class="settings-row">
                <label class="settings-label" for="voice-aliyun-key">阿里云 API Key</label>
                <input class="settings-input" type="password" id="voice-aliyun-key" placeholder="留空则不修改">
              </div>
            </div>
            <div id="voice-cred-tencent" style="display:none;">
              <div class="settings-row">
                <label class="settings-label" for="voice-tencent-sid">SecretId</label>
                <input class="settings-input" type="password" id="voice-tencent-sid" placeholder="留空则不修改">
              </div>
              <div class="settings-row">
                <label class="settings-label" for="voice-tencent-skey">SecretKey</label>
                <input class="settings-input" type="password" id="voice-tencent-skey" placeholder="留空则不修改">
              </div>
              <div class="settings-row">
                <label class="settings-label" for="voice-tencent-appid">AppId</label>
                <input class="settings-input" type="text" id="voice-tencent-appid" placeholder="腾讯云 AppId">
              </div>
            </div>
            <div id="voice-cred-volcengine" style="display:none;">
              <div class="settings-row">
                <label class="settings-label" for="voice-volc-apikey">API Key</label>
                <div class="settings-secret-wrap">
                  <input class="settings-input" type="password" id="voice-volc-apikey" placeholder="输入后自动保存" autocomplete="new-password">
                  <button class="settings-secret-toggle" id="voice-volc-apikey-toggle" type="button" data-visible="false" aria-label="显示 API Key" title="显示 API Key"></button>
                </div>
              </div>
            </div>
            <div id="voice-cred-xunfei" style="display:none;">
              <div class="settings-row">
                <label class="settings-label" for="voice-xunfei-appid">AppId</label>
                <input class="settings-input" type="text" id="voice-xunfei-appid" placeholder="讯飞 AppId">
              </div>
              <div class="settings-row">
                <label class="settings-label" for="voice-xunfei-apikey">ApiKey</label>
                <input class="settings-input" type="password" id="voice-xunfei-apikey" placeholder="留空则不修改">
              </div>
            </div>
          </div>

          <div class="settings-section">
            <div class="settings-section-label">语音识别灵敏度</div>
            <p class="settings-hint">调节麦克风触发阈值。越低越灵敏，越高越需要大声说话。默认 0.008。</p>
            <div class="settings-row">
              <label class="settings-label" for="settings-voice-threshold">触发阈值</label>
              <input type="range" id="settings-voice-threshold" min="0.002" max="0.04" step="0.001" value="0.008" style="flex:1;cursor:pointer;">
              <span id="settings-voice-threshold-val" style="min-width:3.5em;text-align:right;color:var(--ink2);font-size:13px;">0.008</span>
            </div>
          </div>

          <div class="settings-section" id="settings-tts-section">
            <div class="settings-section-label">语音合成（TTS）</div>
            <p class="settings-hint">选服务商 → 填入你自己的 API Key → 选音色即可。ListenHub / VoiceHue / Fish Audio 提供默认音色与请求地址，也可自定义并在线拉取音色列表。</p>
            <!-- 融合版：语音输出本地/云端可选 + 本地多种音色（审理意见） -->
            <div class="settings-row">
              <label class="settings-label" for="voice-output-mode-select">输出方式</label>
              <select class="settings-select" id="voice-output-mode-select">
                <option value="auto">自动（云端优先，失败回本地）</option>
                <option value="cloud">云端音色（多供应商多种）</option>
                <option value="local">本地合成（离线可用，多种音色）</option>
              </select>
            </div>
            <div class="settings-row" id="local-voice-row" style="display:none;">
              <label class="settings-label" for="local-voice-select">本地音色</label>
              <select class="settings-select" id="local-voice-select"></select>
              <button class="settings-save-btn" id="local-voice-test" type="button" style="padding:3px 10px;font-size:12px;">试听</button>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="tts-provider-select">服务商</label>
              <select class="settings-select" id="tts-provider-select">
                <optgroup label="自定义 API Key（默认音色）">
                  <option value="listenhub">ListenHub（播报男声·推荐）</option>
                  <option value="voicehue">VoiceHue（多语言·免费额度）</option>
                  <option value="fishaudio">Fish Audio（Narrator 旁白）</option>
                </optgroup>
                <optgroup label="需自行配置密钥">
                  <option value="doubao">豆包（方舟，流式，中文最自然）</option>
                  <option value="openai">OpenAI TTS（流式，$0.015/千字）</option>
                  <option value="elevenlabs">ElevenLabs（流式，高质量）</option>
                  <option value="volcano">火山引擎（中文，有免费额度）</option>
                  <option value="minimax">MiniMax（已有配置）</option>
                </optgroup>
              </select>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="tts-voice-select">声音</label>
              <select class="settings-select" id="tts-voice-select"></select>
            </div>

            <!-- 三家扩展平台（ListenHub/VoiceHue/Fish Audio）共用配置区：随服务商切换显示 -->
            <div id="tts-extra-config" style="display:none;border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:8px 0;">
              <div class="settings-row">
                <label class="settings-label" for="tts-extra-endpoint">请求地址</label>
                <input class="settings-input" type="text" id="tts-extra-endpoint" placeholder="留空用内置默认地址">
              </div>
              <div class="settings-row">
                <label class="settings-label" for="tts-extra-voice">音色 ID</label>
                <div style="display:flex;gap:6px;flex:1;">
                  <input class="settings-input" type="text" id="tts-extra-voice" placeholder="预置音色已自动填好，可手填任意 ID" style="flex:1;">
                  <button class="settings-save-btn" id="tts-extra-fetch" type="button" style="padding:3px 10px;font-size:12px;white-space:nowrap;">拉取音色</button>
                </div>
              </div>
              <div class="settings-row" id="tts-extra-voice-list-row" style="display:none;">
                <label class="settings-label" for="tts-extra-voice-list">在线音色</label>
                <select class="settings-select" id="tts-extra-voice-list"><option value="">加载中…</option></select>
              </div>
              <div class="settings-row">
                <label class="settings-label" for="tts-extra-key">API Key</label>
                <input class="settings-input" type="password" id="tts-extra-key" placeholder="请填入你自己的 API Key">
              </div>
              <div class="settings-row" id="tts-extra-model-row" style="display:none;">
                <label class="settings-label" for="tts-extra-model">模型</label>
                <input class="settings-input" type="text" id="tts-extra-model" placeholder="s2.1-pro-free">
              </div>
              <p class="settings-hint" id="tts-extra-hint" style="margin:2px 0 0;">请填入你自己的 API Key 后使用；默认音色已预填。「拉取音色」会在线获取可选音色供人工挑选。</p>
            </div>

            <div class="settings-row">
              <label class="settings-label" for="tts-streaming-toggle">流式合成</label>
              <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12px;color:var(--ink2);">
                <input type="checkbox" id="tts-streaming-toggle" />
                边合成边播放，回复更快出声（默认开）
              </label>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="tts-fx-toggle">机器人音效</label>
              <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-size:12px;color:var(--ink2);">
                <input type="checkbox" id="tts-fx-toggle" />
                给当前声音叠加混响 / 机械质感（默认关）
              </label>
            </div>
            <div id="tts-fx-lock" style="display:none;flex-direction:column;align-items:stretch;gap:6px;padding:8px 0 4px;">
              <p class="settings-hint" style="margin:0;color:#e0a64d;">机器人音效需要付费，这是维持这个项目动力，请联系作者索要密码</p>
              <div style="display:flex;gap:8px;align-items:center;">
                <input class="settings-input" type="text" id="tts-fx-pw" placeholder="输入密码解锁" style="flex:1;">
                <button class="settings-save-btn" id="tts-fx-unlock" type="button" style="padding:4px 14px;font-size:12px;">解锁</button>
              </div>
              <span id="tts-fx-unlock-msg" style="font-size:11px;color:var(--ink2);"></span>
            </div>
            <div id="tts-fx-sliders" style="display:none;flex-direction:column;gap:7px;padding:8px 0 4px;">
              <div class="tts-fx-srow"><label for="tts-fx-wet">混响</label><input type="range" id="tts-fx-wet" min="0" max="2" step="0.01"><span id="tts-fx-wet-val"></span></div>
              <div class="tts-fx-srow"><label for="tts-fx-reverbSeconds">混响长度</label><input type="range" id="tts-fx-reverbSeconds" min="0.2" max="3.5" step="0.1"><span id="tts-fx-reverbSeconds-val"></span></div>
              <div class="tts-fx-srow"><label for="tts-fx-driveMix">失真 / 重量</label><input type="range" id="tts-fx-driveMix" min="0" max="2" step="0.01"><span id="tts-fx-driveMix-val"></span></div>
              <div class="tts-fx-srow"><label for="tts-fx-metallic">金属感</label><input type="range" id="tts-fx-metallic" min="0" max="2" step="0.01"><span id="tts-fx-metallic-val"></span></div>
              <div class="tts-fx-srow"><label for="tts-fx-ring">机器人感</label><input type="range" id="tts-fx-ring" min="0" max="2" step="0.01"><span id="tts-fx-ring-val"></span></div>
              <div class="tts-fx-srow"><label for="tts-fx-chorus">合成厚度</label><input type="range" id="tts-fx-chorus" min="0" max="2" step="0.01"><span id="tts-fx-chorus-val"></span></div>
              <div class="tts-fx-srow"><label for="tts-fx-metallicFeedback">金属共振</label><input type="range" id="tts-fx-metallicFeedback" min="0" max="0.92" step="0.01"><span id="tts-fx-metallicFeedback-val"></span></div>
              <div class="tts-fx-srow"><label for="tts-fx-metallicDelayMs">金属音调</label><input type="range" id="tts-fx-metallicDelayMs" min="2" max="20" step="0.5"><span id="tts-fx-metallicDelayMs-val"></span></div>
              <div class="tts-fx-srow"><label for="tts-fx-ringHz">机器人音调</label><input type="range" id="tts-fx-ringHz" min="30" max="600" step="5"><span id="tts-fx-ringHz-val"></span></div>
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="settings-hint" style="margin:0;">拖动即时生效，下次播放 / 试听可听到</span>
                <button class="settings-save-btn" id="tts-fx-reset" type="button" style="padding:3px 10px;font-size:12px;">恢复默认</button>
              </div>
            </div>

            <div id="tts-creds-doubao" style="display:none;">
              <div class="settings-row">
                <label class="settings-label" for="tts-doubao-key">API Key</label>
                <div class="settings-secret-wrap">
                  <input class="settings-input" type="password" id="tts-doubao-key" placeholder="已保存的 Key 会在这里显示" autocomplete="new-password">
                  <button class="settings-secret-toggle" id="tts-doubao-key-toggle" type="button" data-visible="false" aria-label="显示 API Key" title="显示 API Key"></button>
                </div>
              </div>
              <div class="settings-row">
                <label class="settings-label" for="tts-doubao-resource">Resource ID</label>
                <input class="settings-input" type="text" id="tts-doubao-resource" placeholder="自动匹配，或填 seed-tts-2.0 / seed-tts-1.0">
              </div>
              <div class="tts-fx-srow" style="margin-bottom:8px;">
                <label for="tts-doubao-rate">语速</label>
                <input type="range" id="tts-doubao-rate" min="-50" max="100" step="5" value="20">
                <span id="tts-doubao-rate-val">+20</span>
              </div>
              <p class="settings-hint">在<a href="https://console.volcengine.com/speech/new/" target="_blank" style="color:var(--cool)">豆包语音合成控制台</a>获取 API Key。2.0 音色使用 seed-tts-2.0；1.0/moon/BV 音色使用 seed-tts-1.0 或控制台对应资源。</p>
            </div>

            <div id="tts-creds-minimax" style="display:none;">
              <div class="settings-row">
                <label class="settings-label" for="tts-minimax-key">MiniMax API Key</label>
                <input class="settings-input" type="password" id="tts-minimax-key" placeholder="留空则不修改（可与 LLM 共用）">
              </div>
              <p class="settings-hint">可用声音：male-qn-qingse · male-qn-jingying · female-shaonv · female-yujie · presenter_female 等。</p>
            </div>

            <div id="tts-creds-openai">
              <div class="settings-row">
                <label class="settings-label" for="tts-openai-key">OpenAI API Key</label>
                <input class="settings-input" type="password" id="tts-openai-key" placeholder="留空则不修改（可与 LLM 共用）">
              </div>
              <div class="settings-row">
                <label class="settings-label" for="tts-openai-baseurl">Base URL（选填）</label>
                <input class="settings-input" type="text" id="tts-openai-baseurl" placeholder="自定义端点，如 https://api.deepseek.com">
              </div>
              <p class="settings-hint">可用声音：nova · shimmer · alloy · echo · fable · onyx</p>
            </div>

            <div id="tts-creds-elevenlabs" style="display:none;">
              <div class="settings-row">
                <label class="settings-label" for="tts-elevenlabs-key">ElevenLabs API Key</label>
                <input class="settings-input" type="password" id="tts-elevenlabs-key" placeholder="留空则不修改">
              </div>
              <p class="settings-hint">免费套餐每月 10,000 字符。声音 ID 在 ElevenLabs 控制台获取。</p>
            </div>

            <div id="tts-creds-volcano" style="display:none;">
              <div class="settings-row">
                <label class="settings-label" for="tts-volcano-appid">AppId</label>
                <input class="settings-input" type="text" id="tts-volcano-appid" placeholder="火山引擎 TTS AppId">
              </div>
              <div class="settings-row">
                <label class="settings-label" for="tts-volcano-token">Access Token</label>
                <input class="settings-input" type="password" id="tts-volcano-token" placeholder="留空则不修改">
              </div>
              <p class="settings-hint">可用声音：BV001_streaming（通用女声）· BV002_streaming（通用男声）等，在火山引擎控制台查看全部。</p>
            </div>

            <div class="settings-row" style="margin-top:8px;">
              <button class="settings-save-btn" id="tts-test-btn" type="button" style="padding:4px 12px;font-size:12px;">试听</button>
              <span id="tts-test-status" style="color:var(--ink2);font-size:12px;margin-left:8px;"></span>
            </div>
          </div>

          <div class="settings-section">
            <div class="settings-section-label">设备设置</div>
            <div class="settings-row">
              <label class="settings-label" for="voice-lang-select">识别语言</label>
              <select class="settings-select" id="voice-lang-select">
                <option value="zh-CN">中文（普通话）</option>
                <option value="en-US">English (US)</option>
                <option value="ug-CN">ئۇيغۇرچە（维吾尔语）</option>
              </select>
            </div>
            <p class="settings-hint">维吾尔语由科大讯飞 RTASR 提供，需在讯飞控制台单独开通维语权限。</p>
            <div class="settings-row">
              <label class="settings-label" for="voice-mic-select">麦克风</label>
              <select class="settings-select" id="voice-mic-select">
                <option value="">系统默认麦克风</option>
              </select>
              <button class="settings-save-btn" id="voice-refresh-mics" type="button" style="padding:0 10px;">刷新</button>
            </div>
            <p class="settings-hint" id="voice-mic-status" style="margin-top:-2px;">更换麦克风后，重新开启语音对话生效。</p>
            <div class="settings-row">
              <label class="settings-label" for="voice-output-select">输出设备</label>
              <select class="settings-select" id="voice-output-select">
                <option value="">自动（跟随系统，避开虚拟设备）</option>
              </select>
              <button class="settings-save-btn" id="voice-refresh-outputs" type="button" style="padding:0 10px;">刷新</button>
            </div>
            <p class="settings-hint" id="voice-output-status" style="margin-top:-2px;">语音从这里发声。默认自动选择；拔耳机会自动切回扬声器，不会被串流/虚拟声卡占用。</p>
            <div class="settings-row">
              <label class="settings-label" for="voice-auto-send">识别后自动发送</label>
              <input id="voice-auto-send" type="checkbox" checked style="width:auto;flex:none;">
            </div>
            <div class="settings-row">
              <label class="settings-label" for="voice-auto-mic">启动时自动开启麦克风</label>
              <input id="voice-auto-mic" type="checkbox" style="width:auto;flex:none;">
            </div>
            <div class="settings-row">
              <label class="settings-label" for="voice-space-ptt">允许按住空格键说话</label>
              <input id="voice-space-ptt" type="checkbox" checked style="width:auto;flex:none;">
            </div>
            <p class="settings-hint" style="margin-top:-2px;">关闭后，空格键只用于正常输入；仍可使用麦克风按钮开始语音对话。</p>
          </div>

          <div class="settings-section settings-section-action">
            <span class="settings-feedback" id="settings-voice-feedback"></span>
          </div>
        </div>

        <!-- ── 电脑控制 tab ── -->
        <div class="settings-tab" data-tab="computer">
          <div class="settings-section">
            <div class="settings-section-label">功能状态</div>
            <div class="cc-status-card" id="cc-status-card">
              <div class="cc-status-row">
                <span class="cc-status-dot" id="cc-status-dot"></span>
                <span class="cc-status-text" id="cc-status-text">正在检测…</span>
                <span class="cc-mode-badge" id="cc-mode-badge">—</span>
              </div>
              <div class="cc-status-sub" id="cc-status-sub">让 Ella 接管键鼠，替你操作电脑</div>
            </div>
            <div class="settings-row" style="margin-top:12px;">
              <button class="settings-row-action cc-open-btn" id="cc-open-btn" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>打开电脑控制悬浮窗</button>
            </div>
            <p class="settings-hint">打开后，可用自然语言让 Ella 操作电脑；悬浮窗里可看实时屏幕、下指令、一键停止。</p>
          </div>

          <div class="settings-section">
            <div class="settings-section-label">能做什么</div>
            <div class="cc-feature-grid">
              <div class="cc-feature"><span class="cc-feature-icon">👁</span><div><b>看屏幕</b><small>抓取当前桌面画面</small></div></div>
              <div class="cc-feature"><span class="cc-feature-icon">🖱</span><div><b>键鼠控制</b><small>点击 / 输入 / 按键 / 滚动</small></div></div>
              <div class="cc-feature"><span class="cc-feature-icon">💬</span><div><b>说一句话</b><small>用自然语言下达操作指令</small></div></div>
              <div class="cc-feature"><span class="cc-feature-icon">🛡</span><div><b>随时接管</b><small>双击 Esc 紧急停止</small></div></div>
            </div>
          </div>

          <div class="settings-section">
            <div class="settings-section-label">运行时提示</div>
            <p class="settings-hint">Ella 操控电脑时，屏幕四周会亮起紫色光幕、顶部显示「Ella 正在操控你的电脑」，提示你当前电脑正被接管。停止控制后提示自动消失，覆盖层不会常驻。该提示层纯透明、鼠标穿透，不影响你正常使用电脑。</p>
          </div>

          <div class="settings-section">
            <div class="settings-section-label">平台说明</div>
            <p class="settings-hint" id="cc-platform-hint">Windows 11 / macOS：走 OpenSkydive 原生执行器（需在系统安装 OpenSkydive 并授权辅助功能 / 屏幕录制）。Linux：自动降级为内置键鼠控制（看屏幕 + 点击 + 输入），状态栏标注「降级模式」。</p>
          </div>
        </div>

        <!-- ── MCP Client tab ── -->
        <div class="settings-tab" data-tab="mcp">
          <div class="settings-section">
            <div class="settings-section-label">浏览器控制模式</div>
            <div class="settings-row">
              <label class="settings-label" for="settings-browser-mode-select">控制方式</label>
              <select class="settings-select" id="settings-browser-mode-select">
                <option value="auto">自动（推荐 · Ella BrowserSkill）</option>
                <option value="system">系统默认浏览器</option>
                <option value="embedded">内置浏览器（Playwright）</option>
              </select>
            </div>
            <p class="settings-hint">决定 Agent 用哪条路径浏览网页：自动用内置 BrowserSkill（CDP 语义桥），系统用本机默认浏览器，内置用 Playwright 独立浏览器。切换后立即生效。</p>
            <span class="settings-feedback" id="settings-browser-mode-feedback"></span>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">内置工具与能力</div>
            <p class="settings-hint">以下为随应用内置、开箱即用的能力，无需额外配置 MCP Server，可直接由 Agent 调用。</p>
            <div id="builtin-capabilities-list" style="font:12px/1.75 'JetBrains Mono',ui-monospace,monospace;color:var(--ink2);white-space:pre-wrap;">加载中…</div>
          </div>
          <!-- 可视化 MCP 卡片列表：多实例 + 启用/关闭开关 -->
          <div class="settings-section">
            <div class="settings-section-label">MCP Server 管理</div>
            <p class="settings-hint">添加多个 MCP Server，用开关随时启用/关闭，Agent 会自动加载已启用 Server 的工具并按需调用。下方「高级」里可直接编辑完整 JSON。</p>
            <div id="mcp-cards" class="mcp-cards"><div class="mcp-card-empty">正在加载…</div></div>
            <div class="mcp-add-row">
              <select class="settings-select" id="mcp-template-select">
                <option value="custom">自定义 Server…</option>
                <option value="computer">键鼠控制电脑（内置能力提示）</option>
                <option value="filesystem">Filesystem 文件系统（官方）</option>
                <option value="sequential">Sequential Thinking 顺序思考</option>
                <option value="fetch">Fetch 网页抓取（官方）</option>
                <option value="mihome">米家智能家居桥接</option>
              </select>
              <button class="settings-row-action" id="mcp-add-btn" type="button">+ 添加</button>
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">高级 · 本地 MCP Server（stdio）JSON</div>
            <details id="mcp-json-details">
              <summary style="cursor:pointer;font-size:12px;color:var(--dim);margin-bottom:8px;">展开编辑原始 JSON（与上方卡片双向同步）</summary>
              <p class="settings-hint">直接编辑 servers 数组。环境变量会加密保存在本机；已保存的值显示为 [configured]。</p>
              <textarea
              class="settings-input"
              id="mcp-servers-json"
              rows="16"
              spellcheck="false"
              style="width:100%;min-height:280px;resize:vertical;font-family:'JetBrains Mono',ui-monospace,monospace;line-height:1.55;"
            <p class="settings-hint">点击“应用配置并连接”后，Ella会启动已启用的 MCP Server、读取工具目录，并通过 find_tool 按需加载工具。command 会直接启动本地程序，请只配置你信任的 Server。环境变量会加密保存在本机；已保存的值显示为 [configured]。</p>
            <textarea
              class="settings-input"
              id="mcp-servers-json"
              rows="16"
              spellcheck="false"
              style="width:100%;min-height:280px;resize:vertical;font-family:'JetBrains Mono',ui-monospace,monospace;line-height:1.55;"
              placeholder='[
  {
    "id": "example",
    "name": "Example MCP",
    "enabled": true,
    "transport": "stdio",
    "command": "node",
    "args": ["/absolute/path/server.js"],
    "env": {},
    "allowedTools": [],
    "allowAutonomousReadOnly": false,
    "timeoutMs": 60000
  }
]'></textarea>
            </details>
          </div>

          <div class="settings-section">
            <div class="settings-section-label">连接状态</div>
            <pre id="mcp-status" style="margin:0;white-space:pre-wrap;word-break:break-word;color:var(--ink2);font:12px/1.65 'JetBrains Mono',ui-monospace,monospace;">尚未加载</pre>
          </div>

          <div class="settings-section settings-section-action">
            <button class="settings-save-btn" id="settings-save-mcp" type="button">应用配置并连接</button>
            <span class="settings-feedback" id="settings-mcp-feedback"></span>
          </div>
        </div>

        <!-- ── 米家智能家居 tab ── -->
        <div class="settings-tab" data-tab="mijia">
          <div class="settings-section">
            <div class="settings-section-label">连接状态</div>
            <div class="settings-config-row">
              <span class="settings-config-type">米家账号</span>
              <span class="settings-config-info" id="mijia-status-info">检测中…</span>
              <span class="settings-config-dot" id="mijia-status-dot"></span>
            </div>
            <p class="settings-hint">用「米家 App」扫码登录，凭证加密保存在本机。登录后可在下方查看和控制智能家居设备。</p>
          </div>

          <!-- 未登录：登录入口 + 二维码 -->
          <div class="settings-section" id="mijia-login-section">
            <div class="settings-section-label">扫码登录</div>
            <div id="mijia-login-idle">
              <button class="settings-save-btn" id="mijia-login-btn" type="button">获取登录二维码</button>
            </div>
            <div id="mijia-qr-box" style="display:none;text-align:center;">
              <p class="settings-hint" style="margin-bottom:10px;">请用手机「米家 App」扫描下方二维码：</p>
              <img id="mijia-qr-img" src="" alt="米家登录二维码" style="width:220px;height:220px;border-radius:12px;background:#fff;padding:8px;">
              <p class="settings-hint" id="mijia-qr-hint" style="margin-top:10px;">等待扫码…</p>
              <div style="display:flex;gap:10px;justify-content:center;margin-top:10px;">
                <button class="settings-row-action" id="mijia-qr-refresh" type="button">刷新二维码</button>
              </div>
            </div>
            <span class="settings-feedback" id="mijia-login-feedback"></span>
          </div>

          <!-- 已登录：设备列表 -->
          <div class="settings-section" id="mijia-devices-section" style="display:none;">
            <div class="settings-section-label">我的设备</div>
            <div class="mijia-add-row">
              <button class="settings-row-action" id="mijia-devices-refresh" type="button">刷新设备</button>
              <button class="settings-row-action mcp-del" id="mijia-logout-btn" type="button">退出登录</button>
            </div>
            <div id="mijia-devices-list" class="mijia-devices"><div class="mcp-card-empty">加载中…</div></div>
            <span class="settings-feedback" id="mijia-devices-feedback"></span>
          </div>
        </div>

        <!-- ── 安全沙箱 tab ── -->
        <div class="settings-tab" data-tab="security">
          <div class="settings-section">
            <div class="settings-section-label">Agent 权限模式</div>
            <p class="settings-hint">默认「完全访问」，与输入框左下角权限选择器同步。只读规划模式仅允许读取与回答。</p>
            <div class="settings-row">
              <label class="settings-label" for="security-permission-mode">权限模式</label>
              <select class="settings-select" id="security-permission-mode">
                <option value="full">完全访问</option>
                <option value="default">默认权限</option>
                <option value="plan">只读规划</option>
              </select>
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">文件沙箱</div>
            <p class="settings-hint">开启后文件读写只允许在 sandbox/ 目录内。关闭后 Agent 可操作系统任意位置的文件，请谨慎使用。</p>
            <div class="settings-row">
              <label class="settings-label" for="security-file-sandbox">启用文件沙箱</label>
              <label class="settings-toggle">
                <input type="checkbox" id="security-file-sandbox">
                <span class="settings-toggle-track"></span>
              </label>
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">命令执行沙箱</div>
            <p class="settings-hint">开启后 run_command 工作目录锁定在 sandbox/，且禁止使用绝对路径和父目录引用。关闭后命令可访问系统任意目录。</p>
            <div class="settings-row">
              <label class="settings-label" for="security-exec-sandbox">启用执行沙箱</label>
              <label class="settings-toggle">
                <input type="checkbox" id="security-exec-sandbox">
                <span class="settings-toggle-track"></span>
              </label>
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">局域网访问</div>
            <p class="settings-hint">允许同一局域网内的设备访问本机Ella。语音输入需要 HTTPS；远程设置和 WebSocket 使用下方口令配对。开启或关闭后需要重启应用生效。</p>
            <div class="settings-row">
              <label class="settings-label" for="security-lan-access">允许局域网访问</label>
              <label class="settings-toggle">
                <input type="checkbox" id="security-lan-access">
                <span class="settings-toggle-track"></span>
              </label>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="security-lan-token">访问口令</label>
              <input class="settings-input" id="security-lan-token" type="text" readonly placeholder="开启后自动生成">
              <button class="settings-save-btn" id="security-copy-lan-token" type="button" style="width:auto;padding:0 12px;">复制</button>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="security-lan-address">访问地址</label>
              <select class="settings-select" id="security-lan-address"></select>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="security-lan-url">完整链接</label>
              <input class="settings-input" id="security-lan-url" type="text" readonly placeholder="开启并重启后自动生成">
              <button class="settings-save-btn" id="security-copy-lan-url" type="button" style="width:auto;padding:0 12px;">复制链接</button>
            </div>
            <div id="security-lan-share" style="display:none;margin-top:12px;">
              <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start;">
                <div style="text-align:center;">
                  <div class="settings-hint" style="margin-bottom:6px;">① 首次使用：安装根证书</div>
                  <img id="security-lan-cert-qr" alt="局域网根证书二维码" style="width:150px;height:150px;background:#fff;padding:6px;border-radius:8px;">
                  <div style="margin-top:6px;">
                    <a id="security-lan-cert-link" href="#" target="_blank" rel="noreferrer" style="color:var(--cool);font-size:12px;">打开证书地址 ↗</a>
                  </div>
                </div>
                <div style="text-align:center;">
                  <div class="settings-hint" style="margin-bottom:6px;">② 扫码访问Ella</div>
                  <img id="security-lan-access-qr" alt="Ella局域网访问二维码" style="width:200px;height:200px;background:#fff;padding:6px;border-radius:8px;">
                </div>
              </div>
            </div>
            <p class="settings-hint" id="security-lan-hint">口令只用于局域网配对，请勿把完整链接或二维码发给不信任的人。</p>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">工具黑名单</div>
            <p class="settings-hint">勾选后该工具将被拒绝执行，对话中 Agent 调用时会收到"已被安全策略禁用"错误。</p>
            <div class="settings-row"><label class="settings-label"><input type="checkbox" class="security-blocked-tool" value="run_command"> run_command &nbsp;<span style="color:var(--ink2);font-size:12px;">（执行 shell 命令）</span></label></div>
            <div class="settings-row"><label class="settings-label"><input type="checkbox" class="security-blocked-tool" value="chrome_devtools_browser"> 真实 Chrome（BrowserSkill） &nbsp;<span style="color:var(--ink2);font-size:12px;">（所选 Chrome 的全部网页搜索、读取与浏览器操作）</span></label></div>
            <div class="settings-row"><label class="settings-label"><input type="checkbox" class="security-blocked-tool" value="ui_set"> ui_set &nbsp;<span style="color:var(--ink2);font-size:12px;">（投影声明式界面 surface）</span></label></div>
          </div>
          <div class="settings-section settings-section-action">
            <button class="settings-save-btn hidden" id="settings-restart-security" type="button" style="width:auto;padding:0 14px;">立即重启</button>
            <span class="settings-feedback" id="settings-security-feedback"></span>
          </div>
        </div>

        <!-- ── 高级功能 tab ── -->
        <div class="settings-tab" data-tab="advanced">
          <div class="settings-section">
            <div class="settings-section-label">Ella 内置浏览器</div>
            <p class="settings-hint">独立隔离的 Chromium 内核，可被 AI 通过 browser_* 工具实时导航、点击与渲染测试；也支持手动打开与隐藏。</p>
            <div class="settings-row-action">
              <button class="settings-row-action cc-open-btn" id="builtin-browser-open-btn" type="button">打开内置浏览器</button>
              <button class="settings-row-action" id="builtin-browser-close-btn" type="button">隐藏内置浏览器</button>
            </div>
            <span class="settings-feedback" id="builtin-browser-feedback"></span>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">外部浏览器控制（Chrome / Edge）</div>
            <p class="settings-hint">让 AI 直接控制本机 Google Chrome 或 Microsoft Edge（经本地 CDP，复用 browser_* 工具链）。使用独立调试端口与 Ella 专用配置，不干扰日常浏览器；也可填端口连接已开启调试的实例。</p>
            <div class="settings-row">
              <label class="settings-label" for="settings-browser-backend">浏览器后端</label>
              <select class="settings-select" id="settings-browser-backend">
                <option value="embedded">Ella 内置浏览器</option>
                <option value="chrome">Google Chrome（外部）</option>
                <option value="edge">Microsoft Edge（外部）</option>
                <option value="browserskill">BrowserSkill</option>
              </select>
            </div>
            <div class="settings-row" id="browser-chrome-row">
              <label class="settings-label" for="settings-chrome-path">Chrome 路径 / 端口</label>
              <input class="settings-input" id="settings-chrome-path" placeholder="留空自动探测">
              <input class="settings-input" id="settings-chrome-port" type="number" min="1024" max="65535" style="width:92px;flex:none;">
            </div>
            <div class="settings-row" id="browser-edge-row">
              <label class="settings-label" for="settings-edge-path">Edge 路径 / 端口</label>
              <input class="settings-input" id="settings-edge-path" placeholder="留空自动探测">
              <input class="settings-input" id="settings-edge-port" type="number" min="1024" max="65535" style="width:92px;flex:none;">
            </div>
            <span class="settings-feedback" id="settings-browser-feedback"></span>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">心跳</div>
            <p class="settings-hint">控制Ella是否按固定节奏自主思考。关闭后不会再自动触发 L2 心跳，但用户消息和定时提醒仍会正常处理。</p>
            <div class="settings-row">
              <label class="settings-label" for="settings-heartbeat-enabled">启用心跳</label>
              <label class="settings-toggle">
                <input type="checkbox" id="settings-heartbeat-enabled">
                <span class="settings-toggle-track"></span>
              </label>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="settings-heartbeat-interval">默认间隔</label>
              <input class="settings-input" id="settings-heartbeat-interval" type="number" min="1" max="1440" step="1" inputmode="numeric" value="20">
              <span class="settings-value">分钟</span>
            </div>
            <p class="settings-hint">可设置 1–1440 分钟，默认 20 分钟。任务、初次觉醒以及 Agent 临时调整的节奏可能使用更短间隔。</p>
            <div class="settings-row-action">
              <span class="settings-feedback" id="settings-heartbeat-feedback"></span>
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">地图服务</div>
            <p class="settings-hint">为台风监测、位置、行程等功能提供统一真实地图。凭证仅保存在本机加密存储中，不会写入项目源码或返回安全密钥明文。</p>
            <div class="settings-config-row">
              <span class="settings-config-type">状态</span>
              <span class="settings-config-info" id="settings-map-status">正在检查…</span>
              <span class="settings-config-dot" id="settings-map-status-dot"></span>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="settings-map-provider">地图服务商</label>
              <select class="settings-select" id="settings-map-provider">
                <option value="amap">高德地图 JS API 2.0</option>
              </select>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="settings-amap-key">Web 端 Key</label>
              <div class="settings-secret-wrap">
                <input class="settings-input" id="settings-amap-key" type="password" placeholder="留空保持现有 Key 不变" autocomplete="new-password" spellcheck="false">
                <button class="settings-secret-toggle" id="settings-amap-key-toggle" type="button" data-visible="false" aria-label="显示 Web 端 Key" title="显示 Web 端 Key"></button>
              </div>
            </div>
            <div class="settings-row">
              <label class="settings-label" for="settings-amap-security">安全密钥</label>
              <div class="settings-secret-wrap">
                <input class="settings-input" id="settings-amap-security" type="password" placeholder="securityJsCode，留空保持不变" autocomplete="new-password" spellcheck="false">
                <button class="settings-secret-toggle" id="settings-amap-security-toggle" type="button" data-visible="false" aria-label="显示安全密钥" title="显示安全密钥"></button>
              </div>
            </div>
            <p class="settings-hint">请在高德开放平台创建“Web端（JS API）”Key。安全密钥只在本地代理请求中使用，地图页面无法读取其明文。</p>
            <div class="settings-row-action" style="gap:8px;flex-wrap:wrap;">
              <button class="settings-save-btn" id="settings-clear-map" type="button" style="width:auto;padding:0 14px;background:transparent;border:1px solid var(--line);color:var(--ink2);">清除</button>
              <a href="https://console.amap.com/dev/key/app" target="_blank" rel="noreferrer" class="settings-map-link">申请高德 Key ↗</a>
              <span class="settings-feedback" id="settings-map-feedback"></span>
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">共用范围</div>
            <p class="settings-hint">配置一次后，台风监测、天气灾害、位置卡片和后续地图页面都会通过统一 MapService 使用同一地图服务。</p>
          </div>
        </div>

        <!-- ── 更新 tab ── -->
        <div class="settings-tab" data-tab="update">
          <div class="settings-section">
            <div class="settings-section-label">版本信息</div>
            <div class="settings-config-row">
              <span class="settings-config-type">当前版本</span>
              <span class="settings-config-info" id="settings-current-version">—</span>
            </div>
            <div class="settings-config-row">
              <span class="settings-config-type">状态</span>
              <span class="settings-config-info" id="settings-update-status">未检查</span>
            </div>
            <div class="settings-row-action" style="margin-top:12px;gap:8px;flex-wrap:wrap;">
              <button class="settings-save-btn" id="settings-check-update-btn" type="button" style="width:auto;padding:0 14px;">检查更新</button>
              <button class="settings-save-btn hidden" id="settings-download-update-btn" type="button" style="width:auto;padding:0 14px;">前往下载</button>
              <button class="settings-save-btn hidden" id="settings-ignore-update-btn" type="button" style="width:auto;padding:0 14px;background:transparent;border:1px solid var(--line);color:var(--ink2);">忽略此版本</button>
              <span class="settings-feedback" id="settings-update-feedback"></span>
            </div>
            <p class="settings-hint">更新源：GitHub Releases（非强制更新，通过版本号比对；发现新版本后由你自行选择是否下载安装）。</p>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">通知偏好</div>
            <div class="settings-row">
              <label class="settings-label" for="settings-suppress-updates">不再提醒更新</label>
              <label class="settings-toggle">
                <input type="checkbox" id="settings-suppress-updates">
                <span class="settings-toggle-track"></span>
              </label>
            </div>
            <p class="settings-hint">开启后发现新版本时不会弹出提示卡片，仍可在此处手动检查。</p>
          </div>
          <div class="settings-section" id="settings-ignored-section" style="display:none;">
            <div class="settings-section-label">已忽略的版本</div>
            <div class="settings-row">
              <span class="settings-config-info" id="settings-ignored-version-val">—</span>
              <button class="settings-save-btn" id="settings-clear-ignored-btn" type="button" style="width:auto;padding:0 12px;margin-left:auto;">清除忽略</button>
            </div>
          </div>
        </div>

        <!-- ── 关于 tab ── -->
        <div class="settings-tab" data-tab="about">
          <div class="settings-section">
            <div class="settings-section-label">关于 Ella</div>
            <div style="display:flex;align-items:center;gap:14px;margin:8px 0 14px;">
              <div style="width:52px;height:52px;border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:700;color:#fff;background:linear-gradient(135deg,#7c5cff,#b197fc);box-shadow:0 4px 14px rgba(124,92,255,.28);">E</div>
              <div>
                <div style="font-size:20px;font-weight:700;letter-spacing:.4px;">Ella</div>
                <div class="settings-hint" style="margin:2px 0 0;">通用型智能桌面 AI Agent</div>
              </div>
            </div>
            <div class="settings-config-row">
              <span class="settings-config-type" style="white-space:nowrap;min-width:72px;flex:0 0 auto;">正式版本</span>
              <span class="settings-config-info">1.0.00</span>
            </div>
            <div class="settings-config-row">
              <span class="settings-config-type" style="white-space:nowrap;min-width:72px;flex:0 0 auto;">开发者</span>
              <span class="settings-config-info">small-star-wei</span>
            </div>
            <div class="settings-config-row">
              <span class="settings-config-type" style="white-space:nowrap;min-width:72px;flex:0 0 auto;">团队</span>
              <span class="settings-config-info">点星科技（Dianxing Technology）</span>
            </div>
            <div class="settings-config-row">
              <span class="settings-config-type" style="white-space:nowrap;min-width:72px;flex:0 0 auto;">产品类别</span>
              <span class="settings-config-info">Universal AI Agent</span>
            </div>
            <div class="settings-config-row">
              <span class="settings-config-type" style="white-space:nowrap;min-width:72px;flex:0 0 auto;">理念</span>
              <span class="settings-config-info">Intelligence · Reliability · Autonomy · Privacy</span>
            </div>
            <div class="settings-config-row">
              <span class="settings-config-type" style="white-space:nowrap;min-width:72px;flex:0 0 auto;">发行形态</span>
              <span class="settings-config-info">开源版 · 不内置任何 API Key</span>
            </div>
          </div>
          <div class="settings-section">
            <div class="settings-section-label">开源与隐私</div>
            <p class="settings-hint">本版本为开源交付版，不预置任何第三方服务的 API Key 或凭证。模型、语音与工具服务均由用户自行配置，密钥仅保存在本机，不随安装包分发，也不会上传至第三方。</p>
            <p class="settings-hint" style="margin-top:10px;">© 2026 点星科技 · small-star-wei</p>
          </div>
        </div>

      </div><!-- /settings-content -->
    </div><!-- /settings-body -->
  </div>
</div>
`;

const createVoicePanel = () => `
<div class="voice-panel" id="voice-panel">
  <div class="voice-canvas-card">
    <canvas id="voice-canvas" width="160" height="160"></canvas>
  </div>
  <div class="voice-transcript" id="voice-transcript"></div>
</div>
`;

const createVideoPanel = () => `
<div class="video-panel" id="video-panel">
  <div class="media-stage-head">
    <div class="media-stage-title" id="video-title">视频</div>
    <button class="video-exit-btn" id="video-exit-btn" type="button" title="关闭视频">x</button>
  </div>
  <div class="video-surface" id="video-surface">
    <div class="video-backdrop" id="video-backdrop"></div>
    <video id="video-feed" playsinline controls></video>
    <iframe id="video-frame" title="视频播放器" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen hidden></iframe>
    <div class="video-empty" id="video-empty">无视频源</div>
  </div>
</div>
`;

const createAIVideoPanel = () => `
<div class="aivideo-panel" id="aivideo-panel">
  <div class="media-stage-head">
    <div class="media-stage-title">AI 视频生成</div>
    <div class="aivideo-head-spacer"></div>
    <button class="aivideo-new-btn" id="aivideo-new-btn" type="button" title="清空输入">+ 新视频</button>
    <button class="aivideo-exit-btn" id="aivideo-exit-btn" type="button" title="关闭 (Esc)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
  </div>

  <!-- 区1 生成栏 -->
  <div class="aivideo-queue-wrap">
    <div class="aivideo-queue-cap">生成栏 · QUEUE</div>
    <div class="aivideo-queue" id="aivideo-queue"></div>
  </div>

  <!-- 区2 播放区 -->
  <div class="aivideo-player">
    <div class="aivideo-stage is-empty" id="aivideo-stage">
      <video id="aivideo-feed" class="aivideo-feed" playsinline controls hidden></video>
      <button class="aivideo-dl" id="aivideo-dl" type="button" hidden>↓ 下载</button>
      <div class="aivideo-stage-empty" id="aivideo-stage-empty">
        <svg class="aivideo-empty-icon" viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <rect x="6" y="9" width="36" height="30" rx="4" stroke="currentColor" stroke-width="2"/>
          <circle cx="16.5" cy="19" r="3.5" stroke="currentColor" stroke-width="2"/>
          <path d="M9 33l9-9 7 7 6-5 8 8" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        <div class="aivideo-empty-text">暂无资源</div>
        <div class="aivideo-empty-sub">在下方输入提示词或加图，点“生成”</div>
      </div>
    </div>
    <div class="aivideo-player-meta" id="aivideo-player-meta"></div>
  </div>

  <!-- 区3 输入区 -->
  <div class="aivideo-composer">
    <div class="aivideo-dropzone" id="aivideo-dropzone"></div>
    <div class="aivideo-modebar">
      <span class="aivideo-modetag" id="aivideo-modetag">文生视频</span>
      <span class="aivideo-modehint" id="aivideo-modehint">不加图 = 文生视频 · 1 张 = 图生视频 · 2 张 = 首尾帧</span>
    </div>
    <textarea id="aivideo-prompt-input" class="aivideo-prompt-input" rows="1"
      placeholder="描述你想要的画面、动作、镜头运动、光线、风格…（Ctrl+Enter 生成）"></textarea>
    <div class="aivideo-controls">
      <select id="aivideo-ratio" title="画面比例">
        <option value="adaptive">适配图片</option>
        <option value="16:9" selected>16:9</option><option value="9:16">9:16</option><option value="1:1">1:1</option>
        <option value="4:3">4:3</option><option value="3:4">3:4</option><option value="21:9">21:9</option>
      </select>
      <select id="aivideo-resolution" title="分辨率">
        <option value="480p">480p</option><option value="720p" selected>720p</option><option value="1080p">1080p</option>
      </select>
      <select id="aivideo-duration" title="时长（秒）">
        <option value="5" selected>5s</option><option value="10">10s</option><option value="15">15s</option>
      </select>
      <button type="button" class="aivideo-submit" id="aivideo-submit">生成</button>
    </div>
    <div class="aivideo-compose-err" id="aivideo-compose-err" hidden></div>
  </div>

  <input type="file" id="aivideo-file-input" accept="image/*" hidden>
</div>
`;

const createMusicPanel = () => `
<section class="l2-module music-panel" id="music-panel" data-l2-module="music" data-l2-label="正在播放" aria-labelledby="music-panel-title" hidden>
  <div class="media-stage-head">
    <div class="l2-module-kicker">NOW PLAYING</div>
    <div class="music-head-right">
      <span class="music-eq" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
      <button class="music-exit-btn" id="music-exit-btn" type="button" title="退出音乐模式"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </div>
  </div>
  <h2 class="l2-module-title" id="music-panel-title" hidden>正在播放</h2>
  <!-- 两列：左封面，右曲名/歌手/歌词/按钮/进度条 -->
  <div class="music-mini">
    <div class="music-cover" id="music-cover">
      <div class="music-cover-title" id="music-cover-title">♪</div>
      <div class="music-cover-artist" id="music-cover-artist"></div>
    </div>
    <div class="music-mini-body">
      <div class="music-meta">
        <div class="music-meta-title" id="music-meta-title">—</div>
        <div class="music-meta-artist" id="music-meta-artist">—</div>
        <div class="music-meta-lyric" id="music-meta-lyric"></div>
      </div>
      <div class="music-mini-controls">
        <button class="music-ctrl" id="music-prev" type="button" title="上一首">⏮</button>
        <button class="music-ctrl music-ctrl-play" id="music-play" type="button" title="播放/暂停">▶</button>
        <button class="music-ctrl" id="music-next" type="button" title="下一首">⏭</button>
      </div>
      <div class="music-progress-row">
        <span class="music-time" id="music-time-cur">0:00</span>
        <input class="music-seek" id="music-seek" type="range" min="0" max="100" step="0.1" value="0">
        <span class="music-time" id="music-time-total">0:00</span>
      </div>
    </div>
  </div>
  <!-- 展开区：歌词 + 完整控制条（点击卡片头部或展开按钮切换） -->
  <div class="music-expand" id="music-expand" hidden>
    <div class="music-lyrics-pane" id="music-lyrics-pane">
      <div class="music-lyrics-scroll" id="music-lyrics-scroll"></div>
      <div class="music-no-lyrics" id="music-no-lyrics" hidden>— 无歌词 —</div>
    </div>
    <div class="music-controls-row">
      <button class="music-ctrl" id="music-lyric-prev" type="button" title="上一句">↶</button>
      <button class="music-ctrl" id="music-lyric-next" type="button" title="下一句">↷</button>
      <input class="music-vol" id="music-vol" type="range" min="0" max="1" step="0.01" value="0.8" title="音量">
    </div>
  </div>
  <button class="music-expand-toggle" id="music-expand-toggle" type="button" title="展开/收起">展开 ▾</button>
  <audio id="music-audio" preload="auto"></audio>
</section>
`;

const createImagePanel = () => `
<div class="image-panel" id="image-panel">
  <div class="media-stage-head">
    <div class="media-stage-title" id="image-title">图片</div>
    <button class="image-exit-btn" id="image-exit-btn" type="button" title="关闭图片">x</button>
  </div>
  <div class="image-surface" id="image-surface">
    <img id="image-display" alt="" />
    <div class="image-empty" id="image-empty">无图片源</div>
  </div>
</div>
`;

const createPanelTabs = () => `
<button id="panel-l1-tab" class="panel-tab panel-tab-left" aria-label="切换左面板" title="切换左面板 [ "></button>
<button id="panel-l2-tab" class="panel-tab panel-tab-right" aria-label="切换右面板" title="切换右面板 ] "></button>
`;

const createEllaRail = () => `
<nav class="ella-rail" aria-label="窗口工具栏">
  <div class="ella-rail-plus-wrap">
    <button class="ella-rail-btn ella-rail-plus" id="ella-rail-plus" type="button" title="新建窗口" aria-haspopup="true" aria-expanded="false">+</button>
    <div class="ella-rail-menu" id="ella-rail-menu" hidden>
      <div class="ella-rail-menu-title">打开新窗口</div>
      <button type="button" data-rail="summary"><span>📋</span>任务摘要</button>
      <button type="button" data-rail="files"><span>📄</span>文件 · 项目与文件</button>
      <button type="button" data-rail="side-chat"><span>💬</span>侧边对话</button>
      <button type="button" data-rail="code-changes"><span>⇄</span>代码变更</button>
      <button type="button" data-rail="terminal"><span>⌨</span>安全终端</button>
    </div>
  </div>
  <div class="ella-rail-divider"></div>
  <button class="ella-rail-btn" type="button" data-rail="summary" title="任务摘要">📋</button>
  <button class="ella-rail-btn" type="button" data-rail="files" title="文件 · 项目与文件">📄</button>
  <button class="ella-rail-btn" type="button" data-rail="side-chat" title="侧边对话">💬</button>
  <button class="ella-rail-btn" type="button" data-rail="code-changes" title="代码变更">⇄</button>
  <button class="ella-rail-btn" type="button" data-rail="terminal" title="安全终端">⌨</button>
</nav>
`;

export function createBrainUiMarkup() {
  const viewportMarkup = [
    createGraphStage(),
    createPrimaryPanel(),
    createSecondaryPanel(),
    createConsole(),
    createTooltip(),
    createSettingsModal(),
    createVideoPanel(),
    createAIVideoPanel(),
    createImagePanel(),
    createHotspotPanel(),
    createWorldcupPanel(),
    createTyphoonPanel(),
    createDocPanel(),
    createKnowledgePanel(),
  ].join("\n\n");

  return `${createAppTitlebar()}\n\n<main class="app-viewport">${viewportMarkup}</main>\n\n${createChatDropOverlay()}\n\n${createEllaRail()}`;
}

export function renderBrainUiApp(root = document.body) {
  root.dataset.theme = "midnight";
  root.innerHTML = createBrainUiMarkup();
}
