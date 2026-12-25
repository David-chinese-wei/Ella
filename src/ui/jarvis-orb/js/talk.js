'use strict';

let voiceOn = true;
$('#btnVoice').addEventListener('click', e => { voiceOn = !voiceOn; e.currentTarget.setAttribute('aria-pressed', String(voiceOn)); e.currentTarget.querySelector('b').textContent = voiceOn ? '开' : '关'; if (!voiceOn) try { speechSynthesis.cancel(); } catch (_) {} });

/* 粒子云特效开关：默认开启（动态）。关闭后核心变静态，省算力，适配低配手机。
   变量挂在 window 上，loop.js 每帧读取；持久化到 localStorage。 */
try { window.__JARVIS_PARTICLES__ = localStorage.getItem('jarvis.particles') !== 'off'; }
catch (_) { window.__JARVIS_PARTICLES__ = true; }
(function bindParticles() {
  const b = $('#btnParticles');
  if (!b) return;
  const sync = () => {
    const on = window.__JARVIS_PARTICLES__ !== false;
    b.setAttribute('aria-pressed', String(on));
    const lbl = b.querySelector('b'); if (lbl) lbl.textContent = on ? '开' : '关';
  };
  sync();
  b.addEventListener('click', e => {
    e.stopPropagation();
    window.__JARVIS_PARTICLES__ = !(window.__JARVIS_PARTICLES__ !== false);
    try { localStorage.setItem('jarvis.particles', window.__JARVIS_PARTICLES__ ? 'on' : 'off'); } catch (_) {}
    sync();
  });
})();
function speak(text, onEnd) {
  setState('speaking');
  let ended = false; const finish = () => { if (ended) return; ended = true; if (state === 'speaking') setState('idle'); onEnd && onEnd(); };
  typeOut('jarvis', text, 55);
  const fallback = setTimeout(finish, Math.max(2600, text.length * 190));
  if (voiceOn && 'speechSynthesis' in window) {
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text); u.lang = 'zh-CN'; u.rate = 1.05; u.pitch = 0.85;
      const v = speechSynthesis.getVoices().find(v => /zh/i.test(v.lang)); if (v) u.voice = v;
      u.onend = () => { clearTimeout(fallback); setTimeout(finish, 200); };
      speechSynthesis.speak(u);
    } catch (_) {}
  }
}

const focusTimers = {};
function focusPanel(id) { const el = document.getElementById(id); if (!el) return; el.classList.remove('is-focus'); void el.offsetWidth; el.classList.add('is-focus'); clearTimeout(focusTimers[id]); focusTimers[id] = setTimeout(() => el.classList.remove('is-focus'), 6000); /* 不再 scrollIntoView：HUD 是全屏 fixed 布局，滚动 document 会在真机窄屏/输入法弹出时把画面顶到下方黑色无内容区 */ }

let approvalBox = null;

function respond(q) {
  const { cur, next } = schedInfo();
  if (/安排|日程|会议|今天.*(干|做)|几点/.test(q)) {
    focusPanel('pSched');
    const left = SCHED.filter((s, i) => i >= (cur >= 0 ? cur : next >= 0 ? next : SCHED.length)).length;
    if (cur >= 0) return `现在是${SCHED[cur][2]}，到 ${SCHED[cur][1]} 结束。今天还剩 ${left} 项安排。`;
    if (next >= 0) return `今天还有 ${left} 项安排。下一项是 ${SCHED[next][0]} 的${SCHED[next][2]}，内容是${SCHED[next][3]}。`;
    return '今天的安排都结束了。要我帮你把明天的计划排一下吗？';
  }
  if (/天气|出行|下雨|温度|穿|路况|通勤/.test(q)) { focusPanel('pWeather'); return '上海今天多云，18 度，空气优。明天 16 到 24 度。去张江科学城现在出发大约 32 分钟，路上畅通。'; }
  if (/大脑|任务|学习|复盘|agent/i.test(q)) { focusPanel('pAgents'); return '语音服务没连上，左边的 Agent 面板暂时没有实时数据。'; }
  if (/汇报|总结|进度|工作|完成/.test(q)) {
    focusPanel('pReport');
    // 【修复】TASKS 是始终为空的演示占位数组，done 也不会更新；改用真实日程写入的
    // liveTasks / total（panels.js applySchedule），无数据时不再谎报「12 项完成 0 项」。
    if (typeof liveTasks !== 'undefined' && liveTasks && liveTasks.length) {
      const rest = liveTasks.filter(t => !/完成|done|ok/i.test(t[1] || '')).map(t => t[0]).join('、');
      const pct = total ? Math.round(done / total * 100) : 0;
      return `今天 ${total} 项任务完成了 ${done} 项，进度 ${pct}%。${rest ? '还没做完的是' + rest + '。' : '都做完了。'}`;
    }
    return '还没有今天的真实任务数据。告诉我今天要做什么，我来帮你排。';
  }
  if (/你好|在吗|贾维斯|jarvis/i.test(q)) return '我在。有什么需要？';
  return '我在。语音服务还没连上，现在只能演示日程和天气。';
}

let busy = false;
let handle = function (q) {
  q = q.trim(); if (!q) return;
  try { speechSynthesis.cancel(); } catch (_) {}
  busy = true;
  typeOut('you', q, 18, () => {
    setState('thinking');
    setTimeout(() => { const ans = respond(q); speak(ans, () => { busy = false; }); }, 1100 + Math.random() * 500);
  });
};

const SAMPLES = ['今天有什么安排？', '明天天气怎么样？', '拆开一台发动机给我看看', '进入待机'];
$('#chips').innerHTML = SAMPLES.map(s => `<button type="button" class="chip">${s}</button>`).join('');
document.querySelectorAll('.chip').forEach(c => c.addEventListener('click', () => handle(c.textContent)));
$('#form').addEventListener('submit', e => { e.preventDefault(); const v = input.value; input.value = ''; handle(v); });
$('#btnSearch').addEventListener('click', () => { openTalk(); input.focus(); });
$('#knob').addEventListener('click', () => { openTalk(); input.focus(); });
input.addEventListener('focus', openTalk); input.addEventListener('blur', () => scheduleClose(4000));
$('#btnMic').addEventListener('click', () => toggleListen());
$('#btnMenu').addEventListener('click', e => { const pop = $('#menuPop'); pop.hidden = !pop.hidden; e.currentTarget.setAttribute('aria-expanded', String(!pop.hidden)); });
document.addEventListener('click', e => { if (!e.target.closest('.menu-wrap')) { $('#menuPop').hidden = true; $('#btnMenu').setAttribute('aria-expanded', 'false'); } });

let listenTimer = null, sampleIdx = 0, heard = '';
/* 【修复】演示态麦克风不再伪造预设提示词当"听到的话"。
   真实语音识别由本地 ASR 经 WebSocket 桥接（live.js）处理；这里的演示只做聆听态视觉，
   绝不把 SAMPLES 里的预设提示词自动发出去——否则用户说话没被识别时就误发了预设词。 */
function startListen() {
  if (state === 'listening') return;
  try { speechSynthesis.cancel(); } catch (_) {}
  clearInterval(typeTimer); setState('listening');
  heard = '';
  sub.innerHTML = '<span class="who you">YOU</span><span style="color:var(--ink-3)">正在聆听…（语音服务未连接时无法识别）</span>';
}
function stopListen() {
  if (state !== 'listening') return; clearInterval(listenTimer);
  // 演示态没有真实识别结果 → 不发送任何预设提示词，只提示
  if (!heard.trim()) {
    setState('idle');
    sub.innerHTML = '<span class="who">JARVIS</span>没听清，请通过文字输入框或连接语音服务后再说。';
    return;
  }
  setState('thinking');
  sub.innerHTML = '<span class="who you">YOU</span>' + escapeHtml(heard);
  setTimeout(() => speak(respond(heard)), 1100);
}
let clickListen = null;
/* 【修复】移除 3.2 秒自动提交：改为手动点一下开始、再点一下结束。
   自动提交是"没识别到却发出预设提示词"的直接触发源。 */
function toggleListen() { if (state === 'listening') { stopListen(); } else { startListen(); } }
$('#mic').addEventListener('click', toggleListen);
addEventListener('keydown', e => {
  const typing = document.activeElement === input;
  if (e.code === 'Space' && !typing && !e.repeat && !(document.activeElement && /BUTTON/.test(document.activeElement.tagName))) { e.preventDefault(); clearTimeout(clickListen); startListen(); }
  else if (e.key === 'Escape') { try { speechSynthesis.cancel(); } catch (_) {} clearInterval(typeTimer); clearInterval(listenTimer); clearTimeout(clickListen); if (approvalBox && approvalBox.isConnected) approvalBox.querySelector('.no').click(); setState('idle'); sub.innerHTML = '<span class="who">JARVIS</span>好的，已停止。'; }
  else if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) { e.preventDefault(); openTalk(); input.focus(); }
});
addEventListener('keyup', e => { if (e.code === 'Space' && state === 'listening' && document.activeElement !== input) stopListen(); });
/* while a machine hologram is live, a click on the core belongs to the hologram (machine.js) */
const machListen = toggleListen;
toggleListen = (...a) => { if (machLive()) return; return machListen(...a); };
