'use strict';
/* ---------------- interaction ---------------- */
const sub = $('#subtitle'), stateText = $('#stateText'), badge = $('#badge'), input = $('#cmd');
const STATE_LABEL = { idle: '待命中', listening: '正在聆听…', thinking: '思考中…', speaking: '正在回答', boot: '启动中…' };
let closeT = null;
function openTalk() { clearTimeout(closeT); document.body.classList.add('talk'); }
function scheduleClose(ms = 6000) { clearTimeout(closeT); closeT = setTimeout(() => { if (state === 'idle' && document.activeElement !== input && !input.value && !(approvalBox && approvalBox.isConnected)) document.body.classList.remove('talk'); }, ms); }
let dormT = 0, dormAsked = false, dormHold = false;   /* asked: go to standby once Jarvis finishes speaking; hold: stay there until the next "Hey Jarvis" */
/* 【embed 常驻】Ella 左栏的粒子云是常驻展示组件，不该像手机 HUD 那样空闲 15s 后
   进入 dormant 休眠态（uDorm 把外围丝带粒子压暗、只剩中心小球 → 用户看到的"好小"）。
   嵌入模式直接禁用休眠，粒子云始终保持完整尺寸的明亮星环/丝带。 */
const EMBED_STANDBY_OFF = new URLSearchParams(location.search).get('embed') === '1';
function wakeUI() { if (dormHold) return; clearTimeout(dormT); document.body.classList.remove('dormant'); }
function dormNow() {
  if (EMBED_STANDBY_OFF) return;
  try { if (window.JVLOG) window.JVLOG.add('AUTO', 'dormNow 触发→进入休眠(dormant)，HUD 隐藏'); } catch (_) {}
  clearTimeout(dormT); dormAsked = false; dormHold = true; holoHide(); document.body.classList.add('dormant');
}
function sleepUI(ms = 15000) {                 /* back to the starfield once the conversation has been quiet a while */
  if (EMBED_STANDBY_OFF) return;
  clearTimeout(dormT);
  dormT = setTimeout(() => {
    if (state === 'idle' && !(window.SHIP && window.SHIP.state.on) && document.activeElement !== input && !input.value && !(approvalBox && approvalBox.isConnected)) { try { if (window.JVLOG) window.JVLOG.add('AUTO', 'sleepUI 超时→进入休眠(dormant)，HUD 隐藏'); } catch (_) {} holoHide(); document.body.classList.add('dormant'); }
    else sleepUI(5000);
  }, ms);
}
addEventListener('keydown', e => { if (!e.metaKey && !e.ctrlKey && document.body.classList.contains('dormant')) { dormHold = false; wakeUI(); sleepUI(30000); } }, true);
addEventListener('pointerdown', () => { if (document.body.classList.contains('dormant')) { dormHold = false; wakeUI(); sleepUI(30000); } }, true);

/* ---------------- 沉浸模式：AI 可隐藏全部 HUD 模块，只留粒子云 ----------------
   由 hud_mode 消息（type:'hud_mode', mode:'immersive'|'normal'）驱动。
   退出方式三重保险：①右下角小退出按钮 ②双击粒子云画布 ③语音唤醒词（AI 侧发 normal）。 */
let immersiveT = 0;
function applyHudMode(on) {
  const body = document.body;
  if (on) {
    body.classList.add('immersive');
    clearTimeout(immersiveT);
    // 30 秒无操作自动退出，避免用户卡在全屏粒子云里
    immersiveT = setTimeout(() => applyHudMode(false), 30000);
  } else {
    body.classList.remove('immersive');
    clearTimeout(immersiveT);
    try { window.JarvisBridge && JarvisBridge.post(JSON.stringify({ type: 'hud_mode_result', mode: 'normal' })); } catch (_) {}
  }
  // 有退出按钮时同步其显示
  const eb = document.getElementById('immersiveExit');
  if (eb) eb.style.display = on ? 'flex' : 'none';
  // 沉浸模式下重置空闲计时，避免休眠 class 干扰
  if (on) { dormHold = false; wakeUI(); }
}
function ensureImmersiveExit() {
  if (document.getElementById('immersiveExit')) return;
  const b = document.createElement('button');
  b.id = 'immersiveExit';
  b.textContent = '退出沉浸';
  b.setAttribute('aria-label', '退出沉浸模式，恢复 HUD 界面');
  b.style.cssText = 'position:fixed;right:calc(18px + env(safe-area-inset-right,0px));top:calc(18px + env(safe-area-inset-top,0px));z-index:1300;' +
    'padding:8px 16px;border:1px solid rgba(var(--sk-pri,127,219,255),.42);border-radius:20px;' +
    'background:rgba(6,20,30,.55);color:#bfe9ff;font:600 12px/1 ui-monospace,monospace;letter-spacing:.14em;' +
    'cursor:pointer;backdrop-filter:blur(8px);display:none;transition:opacity .3s';
  b.addEventListener('click', e => { e.stopPropagation(); applyHudMode(false); });
  document.body.appendChild(b);
  // 双击画布退出
  const stage = document.getElementById('stage');
  if (stage) stage.addEventListener('dblclick', e => { if (document.body.classList.contains('immersive')) { e.stopPropagation(); applyHudMode(false); } }, true);
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ensureImmersiveExit); else ensureImmersiveExit();
function setState(s) { if (dormAsked && s !== 'speaking' && s !== 'thinking') dormNow(); if (s === 'listening' || s === 'thinking' || s === 'speaking') wakeUI(); else if (s === 'idle' && !document.body.classList.contains('dormant')) sleepUI(); state = s; document.body.dataset.state = s; stateText.textContent = STATE_LABEL[s]; badge.textContent = s === 'listening' ? 'LISTENING' : 'THINKING'; if (s === 'listening' || s === 'thinking' || s === 'speaking') openTalk(); else if (s === 'idle') scheduleClose(); }
let typeTimer = null;

/* 【切回 HUD 输入框消失修复】
   从别的标签切走时，HUD WebView 进入后台但 JS 定时器仍走：scheduleClose() 6s 后移除
   body.talk、sleepUI() 15s 后加 body.dormant，两者都会隐藏 .talk-ui（含 #cmd 输入框）。
   切回 HUD 时 Native 调此函数，强制唤醒：清除休眠、重新 openTalk，并按当前 state 决定是否
   继续排休眠。这样无论离开多久，切回来输入框都在。 */
function wakeForNative() {
  try {
    dormHold = false; dormAsked = false;
    clearTimeout(dormT); clearTimeout(closeT);
    document.body.classList.remove('dormant');
    openTalk();                       // 立刻恢复 body.talk → 输入框可见
    if (state === 'idle') sleepUI(30000); else scheduleClose(12000);
  } catch (e) {}
}
window.__JARVIS_WAKE_HUD__ = wakeForNative;
