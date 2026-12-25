/* 贾维斯粒子云嵌入桥接（融合版）：
   - 进入 embed-mode：隐藏大 HUD 文字三栏，只留粒子云舞台；
   - 提供精简控制条：造型切换 / 缩放 / 全屏 / 亮暗主题 / 暂停；
   - 与父窗口（Brain UI）双向 postMessage：
       parent → iframe: {__jarvis:1, action:'shape'|'reset'|'scale'|'theme'|'pause'|'wake', value}
       iframe → parent: {__jarvis:1, event:'ready'|'shapeChanged'|'state', ...}
*/
(function () {
  'use strict';
  if (window.__JARVIS_EMBED_READY__) return;
  window.__JARVIS_EMBED_READY__ = true;

  const qs = new URLSearchParams(location.search);
  const isEmbed = qs.get('embed') === '1';
  if (!isEmbed) return;

  document.body.classList.add('embed-mode');
  // 透明舞台：html 元素也要透明，否则 canvas alpha=0 后会透出 html 的默认底色
  // （部分 Chromium/WebView 上表现为黑块或白块）。
  // white=1（独立粒子云窗口）例外：整页铺纯白，配合 core.js 的白色 clearColor。
  const whiteStage = qs.get('white') === '1';
  if (whiteStage) document.body.classList.add('embed-white');
  try {
    const bg = whiteStage ? '#ffffff' : 'transparent';
    document.documentElement.style.background = bg;
    document.documentElement.style.backgroundColor = bg;
  } catch (_) {}
  // 常驻展示：清掉手机 HUD 的 dormant 休眠态（会把丝带压暗成中心小球），
  // interaction.js 已禁用 embed 下的休眠定时器，这里再兜底移除已存在的 class。
  document.body.classList.remove('dormant');
  const light = qs.get('theme') === 'light';
  if (light) document.body.classList.add('embed-light');

  function log(...a) { try { console.log('[jarvis-embed]', ...a); } catch (_) {} }
  function postToParent(payload) {
    try { window.parent && window.parent.postMessage(Object.assign({ __jarvis: 1 }, payload), '*'); } catch (_) {}
  }
  // 控制条/标题元素集合（buildBar 里填充），供父窗口 chrome 显隐指令使用
  let chromeEls = [];

  // ---- 控制条 DOM ----
  function buildBar() {
    const title = document.createElement('div');
    title.id = 'jarvis-embed-title';
    title.textContent = 'JARVIS · 粒子云';
    document.body.appendChild(title);

    const bar = document.createElement('div');
    bar.id = 'jarvis-embed-bar';
    bar.innerHTML = `
      <span class="jeb-label">造型</span>
      <select id="jeb-shape" title="AI 可编排粒子造型"><option value="">球状(默认)</option></select>
      <button id="jeb-reset" title="恢复常驻粒子云">复位</button>
      <span class="jeb-spacer"></span>
      <span class="jeb-label">缩放</span>
      <input id="jeb-scale" type="range" min="0.5" max="1.8" step="0.05" value="1" title="粒子云缩放">
      <button id="jeb-full" title="全屏/退出">⛶ 全屏</button>
      <button id="jeb-theme" title="切换暗/亮">🌙 暗</button>
      <button id="jeb-pause" title="暂停/继续粒子动画">⏸ 暂停</button>
    `;
    document.body.appendChild(bar);

    const shapeSel = bar.querySelector('#jeb-shape');
    // 造型列表来自 presets.js 的 window.PRESETS.list()
    function fillShapes(tries = 0) {
      const P = window.PRESETS || window.__JARVIS_PRESETS__;
      if (!P || typeof P.list !== 'function') {
        if (tries < 40) return setTimeout(() => fillShapes(tries + 1), 250);
        return;
      }
      try {
        const list = P.list() || [];
        for (const item of list) {
          const opt = document.createElement('option');
          opt.value = item.name;
          opt.textContent = item.zh || item.en || item.name;
          shapeSel.appendChild(opt);
        }
        log('shapes loaded:', list.length);
      } catch (e) { log('fillShapes error:', e?.message); }
    }
    fillShapes();

    shapeSel.addEventListener('change', () => {
      const name = shapeSel.value;
      if (!name) { doReset(); return; }
      doShape(name);
    });
    bar.querySelector('#jeb-reset').addEventListener('click', doReset);
    bar.querySelector('#jeb-scale').addEventListener('input', (e) => doScale(parseFloat(e.target.value)));
    bar.querySelector('#jeb-full').addEventListener('click', toggleFullscreen);
    const themeBtn = bar.querySelector('#jeb-theme');
    themeBtn.addEventListener('click', () => {
      const nowLight = document.body.classList.toggle('embed-light');
      themeBtn.textContent = nowLight ? '☀ 亮' : '🌙 暗';
      postToParent({ event: 'theme', value: nowLight ? 'light' : 'dark' });
    });
    if (light) themeBtn.textContent = '☀ 亮';
    const pauseBtn = bar.querySelector('#jeb-pause');
    pauseBtn.addEventListener('click', () => {
      const paused = !!window.__JARVIS_PAUSED__;
      if (typeof window.__JARVIS_SET_PAUSED__ === 'function') window.__JARVIS_SET_PAUSED__(!paused);
      window.__JARVIS_PAUSED__ = !paused;
      pauseBtn.textContent = paused ? '⏸ 暂停' : '▶ 继续';
      pauseBtn.classList.toggle('on', !paused);
    });

    // ---- 控制条/标题：5 秒无操作自动隐藏，鼠标移入粒子云区域才显示 ----
    // 与手机端 HUD 一致：调试控件平时不打扰，鼠标活动/操作时浮现。
    const chrome = [bar, title];
    chromeEls = chrome;
    let hideTimer = null;
    function showChrome() {
      chrome.forEach(el => el.classList.remove('jeb-idle'));
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => chrome.forEach(el => el.classList.add('jeb-idle')), 5000);
    }
    // 鼠标在 iframe（粒子云框）内真正移动 → 显示并重置计时
    // 只认带实际位移的 pointermove，避免 mouseenter/静态事件误触发导致永不隐藏
    let lastPt = { x: -1, y: -1 };
    document.addEventListener('pointermove', (e) => {
      const moved = Math.abs(e.clientX - lastPt.x) + Math.abs(e.clientY - lastPt.y);
      if (moved > 2) { lastPt = { x: e.clientX, y: e.clientY }; showChrome(); }
    }, { passive: true });
    // 鼠标进入粒子云区域 / 在区域内滚动滚轮 → 立即浮现（对齐"鼠标滚到这个区域内才显示"）
    // 这两类事件都是离散的，只在发生时重置一次计时，不阻止 5 秒后照常隐藏。
    document.addEventListener('pointerenter', showChrome, { passive: true });
    document.addEventListener('wheel', showChrome, { passive: true });
    // 操作控制条（点击/选择/拖动）也重置计时，避免操作中途消失
    bar.addEventListener('pointerdown', showChrome, { passive: true });
    bar.addEventListener('change', showChrome, { passive: true });
    showChrome(); // 初始显示，5 秒后隐藏
  }

  function doShape(name, opts) {
    opts = opts || {};
    // 文字/时钟造型支持 AI 指定文案：text=原文，phrase=内置文案键（welcome/hello/...）。
    // 任何一环缺 text/phrase 都会退回默认 JARVIS —— 这是"文字预设显示能操作但没生效"的根因。
    const showOpts = { text: opts.text, phrase: opts.phrase, scale: opts.scale, color: opts.color };
    // music 不是 PRESETS 里的造型，而是独立的 MUSIC 面板模块；AI 传 shape=music 时走这里。
    if (name === 'music' && window.MUSIC && typeof window.MUSIC.show === 'function') {
      try { window.MUSIC.show({ title: '', artist: '', playing: true }); } catch (e) { log('music show error:', e?.message); }
    } else {
      const P = window.PRESETS || window.__JARVIS_PRESETS__;
      if (P && typeof P.show === 'function') {
        try { P.show(name, showOpts); } catch (e) { log('show error:', e?.message); }
      } else if (typeof window.__JVApplyParticle === 'function') {
        try { window.__JVApplyParticle({ action: 'show', preset: name, opts: showOpts }); } catch (_) {}
      }
    }
    // 同步下拉框显示：AI/父窗口改造型后，控制条要反映当前造型（否则仍显示"球状(默认)"）
    const sel = document.getElementById('jeb-shape');
    if (sel && name) sel.value = name;
    // 切换造型可能重建场景对象，延迟重新去掉背景板装饰
    setTimeout(stripBackdrop, 60); setTimeout(stripBackdrop, 350);
    postToParent({ event: 'shapeChanged', value: name });
  }
  function doReset() {
    // 复位时若正处于音乐面板，先隐藏它，再复位常驻粒子云。
    if (window.MUSIC && typeof window.MUSIC.hide === 'function') {
      try { window.MUSIC.hide(); } catch (_) {}
    }
    const P = window.PRESETS || window.__JARVIS_PRESETS__;
    if (P && typeof P.reset === 'function') { try { P.reset(); } catch (_) {} }
    const sel = document.getElementById('jeb-shape'); if (sel) sel.value = '';
    setTimeout(stripBackdrop, 60); setTimeout(stripBackdrop, 350);
    postToParent({ event: 'shapeChanged', value: '' });
  }
  function doScale(v) {
    if (!isFinite(v)) return;
    const P = window.PRESETS || window.__JARVIS_PRESETS__;
    if (P && typeof P.setScale === 'function') { try { P.setScale(v); } catch (_) {} }
    postToParent({ event: 'scale', value: v });
  }
  function toggleFullscreen() {
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
    } catch (_) {}
  }

  // ---- 父窗口指令 ----
  // 提取为具名函数：既供 postMessage 监听，也供独立全屏展示窗口的 preload 直接调用
  // （该窗口直接加载 orb.html，没有外层父页面转发 postMessage）。
  function handleCommand(d) {
    if (!d) return;
    switch (d.action) {
      case 'shape': doShape(d.value, d); break;
      /* 【Ella 控制粒子云颜色】任意单色/混合色/恢复默认。优先作用常驻云（默认视角可见），
         造型层若处于激活状态也同步着色，保证任何情况下都能看到颜色变化。 */
      case 'color': {
        let res = null;
        try {
          if (typeof window.__JARVIS_SET_CLOUD_COLOR__ === 'function') {
            res = window.__JARVIS_SET_CLOUD_COLOR__(d.value);
          }
        } catch (e) { log('cloud color error:', e && e.message); }
        // 造型层同步（applyColor 只认 #RRGGBB/色名/rainbow/default，混合色交给常驻云即可）
        try {
          const P = window.PRESETS || window.__JARVIS_PRESETS__;
          if (P && typeof P.applyColor === 'function') P.applyColor(d.value);
        } catch (_) {}
        postToParent({ event: 'colorChanged', value: d.value, result: res });
        break;
      }
      case 'reset': doReset(); break;
      case 'scale': {
        const sel = document.getElementById('jeb-scale');
        if (sel) sel.value = d.value;
        doScale(Number(d.value)); break;
      }
      case 'theme': {
        const wantLight = d.value === 'light';
        document.body.classList.toggle('embed-light', wantLight);
        const b = document.getElementById('jeb-theme'); if (b) b.textContent = wantLight ? '☀ 亮' : '🌙 暗';
        break;
      }
      case 'pause': {
        const b = document.getElementById('jeb-pause'); if (b) b.click(); break;
      }
      case 'wake': {
        if (typeof window.__JARVIS_SET_PAUSED__ === 'function') window.__JARVIS_SET_PAUSED__(false);
        window.__JARVIS_PAUSED__ = false;
        if (typeof window.__JARVIS_FORCE_RESIZE__ === 'function') window.__JARVIS_FORCE_RESIZE__();
        break;
      }
      /* 【回话形态】父窗口把 Ella 的语音状态（thinking/speaking/idle/listening）推进来，
         切 loop.js 的 state → thinking/speaking 时 uMob→1，粒子云收拢成莫比乌斯带；
         idle 时释放回常驻云。独立粒子云窗口与主界面左栏共用这条协议。 */
      case 'state': {
        const s = d.value === 'speaking' ? 'speaking'
                : d.value === 'thinking' ? 'thinking'
                : d.value === 'listening' ? 'listening' : 'idle';
        window.__JARVIS_EMBED_STATE__ = s;   // 缓存：setter 未就绪时 start.js 后可补应用
        if (typeof window.__JARVIS_SET_STATE__ === 'function') {
          window.__JARVIS_SET_STATE__(s);
        } else {
          let n = 0, t = setInterval(() => {
            if (typeof window.__JARVIS_SET_STATE__ === 'function') {
              window.__JARVIS_SET_STATE__(window.__JARVIS_EMBED_STATE__); clearInterval(t);
            } else if (++n > 60) clearInterval(t);
          }, 100);
        }
        break;
      }
      /* 【真实音频驱动粒子云跳动】父窗口每帧推来 TTS 实时音量（voice-core.js RMS）。
         写入带时间戳的全局量，loop.js 读取它驱动 uVib —— 粒子云随真实语音起伏，
         而非数学模拟。200ms 未更新则 loop.js 自动回退到内置包络。 */
      case 'level': {
        const lv = Number(d.value);
        window.__JARVIS_AUDIO_LEVEL__ = { level: isFinite(lv) ? lv : 0, at: Date.now() };
        break;
      }
      /* 【音乐数据注入】父窗口（主界面/独立粒子云窗口）把当前播放曲目推送进来，
         交给 music.js 显示真实"音乐"造型面板；同时写入全局供 loop.js 的节拍律动读取。 */
      case 'music': {
        const m = d.value || {};
        try {
          if (window.MUSIC && typeof window.MUSIC.onMessage === 'function') {
            const act = m.action || (m.title ? 'show' : 'hide');
            window.MUSIC.onMessage(Object.assign({ action: act }, m));
          }
        } catch (e) { log('music update error:', e && e.message); }
        window.__JARVIS_MUSIC_STATE__ = Object.assign({ at: Date.now() }, m);
        break;
      }
      /* 【音乐节拍】父窗口分析正在播放曲目的低频能量后推来鼓点脉冲，
         交给 music.js 的 onBeat → loop.js 的 beatPulse 驱动球体跳动。 */
      case 'beat': {
        try {
          if (window.MUSIC && typeof window.MUSIC.onMessage === 'function') {
            window.MUSIC.onMessage(Object.assign({ action: 'beat' }, d.value || {}));
          }
        } catch (e) { log('beat update error:', e && e.message); }
        break;
      }
      /* 父窗口统一控制控制条显隐（独立窗口鼠标常在 iframe 外，这里被动跟随） */
      case 'chrome': {
        const show = d.value !== 'hide';
        chromeEls.forEach(el => el.classList.toggle('jeb-idle', !show));
        break;
      }
      default: break;
    }
  }
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.__jarvis !== 1) return;
    handleCommand(d);
  });
  // 独立全屏展示窗口：preload 收到主进程的 particle-stage:control 后经此入口下发指令。
  // chrome=0 时没有控制条，造型/文字/颜色/状态等全部由 AI 通过这条链路驱动。
  window.__JARVIS_STAGE_CONTROL__ = (data) => {
    try { handleCommand(Object.assign({ __jarvis: 1 }, data || {})); } catch (e) { log('stage control error:', e && e.message); }
  };

  // ---- 嵌入模式：去掉 JARVIS HUD 的背景板装饰，只留粒子云主体 ----
  // 背景装饰 = 天空渐变(SKY) + 环境星点/橙红圆斑/青色竖条(HOST_OBJECTS[0..5] 与 scene[1,2,3,6,7]) + vignette 暗角。
  // 粒子云主体 = HOST_WORLD 整体（含 host[6/7/8] 的轨道环/密集粒子），必须保留可见。
  // 注意：不能隐藏 HOST_WORLD(scene[0])，否则主体一起消失；也不能隐藏 scene[4/5]（部分造型依赖）。
  function stripBackdrop() {
    try {
      // 1) 背景宿主对象（星点/圆斑/竖条/能量线）
      if (Array.isArray(window.__JARVIS_HOST_OBJECTS__)) {
        window.__JARVIS_HOST_OBJECTS__.slice(0, 6).forEach(o => { if (o) o.visible = false })
      }
      // 2) 场景里的独立环境层：1=SKY, 2/3/7=环境粒子, 6=竖条 LineSegments
      const scene = window.__JARVIS_SKY__ && window.__JARVIS_SKY__.parent
      if (scene && Array.isArray(scene.children)) {
        [1, 2, 3, 6, 7].forEach(i => { if (scene.children[i]) scene.children[i].visible = false })
      }
      // 3) DOM 背景层：暗角 + 皮肤底图
      const vignette = document.querySelector('.vignette')
      if (vignette) vignette.style.display = 'none'
      const skinBg = document.getElementById('skinBg')
      if (skinBg) skinBg.style.display = 'none'
      // 4) 大脑对话窗口浮层 / demo overlay：黑底面板，embed 下必须隐藏，否则粒子云舞台变黑底
      ;['brainWin', 'bwIn'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none' })
      ;['rd-top', 'sx-top', 'demo-overlay'].forEach(cls => {
        document.querySelectorAll('.' + cls).forEach(el => { el.style.display = 'none' })
      })
    } catch (e) { log('stripBackdrop error:', e && e.message) }
  }

  // ---- 就绪：等 boot 完成 ----
  let readySent = false;
  function checkReady() {
    if (readySent) return;
    if (window.PRESETS || window.__JARVIS_PRESETS__) {
      readySent = true;
      stripBackdrop();
      // chrome=0（独立全屏展示窗口）：不渲染控制条/标题，纯粒子云。
      const noChrome = qs.get('chrome') === '0';
      if (!noChrome) buildBar();
      if (typeof window.__JARVIS_FORCE_RESIZE__ === 'function') {
        setTimeout(() => window.__JARVIS_FORCE_RESIZE__(), 120);
      }
      // 独立展示窗口：preload 暴露 particleStage.onControl，把主进程控制指令接进来。
      try {
        if (window.particleStage && typeof window.particleStage.onControl === 'function') {
          window.particleStage.onControl((cmd) => {
            if (typeof window.__JARVIS_STAGE_CONTROL__ === 'function') window.__JARVIS_STAGE_CONTROL__(cmd);
          });
        }
      } catch (_) {}
      postToParent({ event: 'ready', shapes: (() => { try { return (window.PRESETS?.list?.() || []).map(x => x.name); } catch (_) { return []; } })() });
    } else {
      setTimeout(checkReady, 200);
    }
  }
  // boot.bundle.js 异步注入经典脚本，轮询等待 PRESETS
  setTimeout(checkReady, 300);
  window.addEventListener('error', (e) => log('page error:', e?.message));
})();
