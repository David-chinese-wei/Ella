'use strict';
/* ============================================================
 * particle-boot.js — 粒子指令「直连 + 回执」通道（排查决胜点）
 *
 * 背景：此前 AI 的 particle_shape 走
 *   Java emit → window.onJarvis → bridge-adapter 的假 WebSocket 队列 → live.js onmessage → PRESETS
 * 这条链路的每一跳都可能静默丢消息（onJarvis 未定义 / __jarvisSocket 未建 / onmessage 未绑定 /
 * presets.js 尚未执行）。任何一跳失手，表现都是「AI 说摆好了，屏幕没反应」，而且没有任何报错。
 *
 * 本文件彻底绕开该链路：
 *   原生 evaluateJavascript 直接调用 window.__JVApplyParticle(msg)
 *   → 就绪则立即执行，未就绪则入队（PRESETS 一出现自动补发）
 *   → 700ms 后复核 PRESETS.isActive() 是否真的生效
 *   → 通过 JarvisBridge.post({type:'particle_ack', seq, ok, ...}) 回执给原生
 *
 * 原生侧（ParticlePortServer）拿不到回执会重试、记录日志、并对 AI 如实报告失败原因。
 * ============================================================ */
(function () {
  if (window.__JV_PARTICLE_BOOT__) return;
  window.__JV_PARTICLE_BOOT__ = true;

  var Q = [];              // 待执行队列：{ m, at }
  var RETRY_MS = 60000;    // 队列最长等待 PRESETS 的时间

  function log(cat, msg) {
    try { if (window.JVLOG) window.JVLOG.add(cat, msg); } catch (_) {}
  }
  function post(o) {
    try { if (window.JarvisBridge && JarvisBridge.post) JarvisBridge.post(JSON.stringify(o)); } catch (_) {}
  }
  function now() { try { return (window.performance && performance.now) ? performance.now() : Date.now(); } catch (_) { return Date.now(); } }
  function ready() { return !!(window.PRESETS && typeof window.PRESETS.onMessage === 'function'); }
  function isActive() { try { return !!(window.PRESETS && window.PRESETS.isActive && window.PRESETS.isActive()); } catch (_) { return false; } }
  function current() { try { return (window.PRESETS && window.PRESETS.current && window.PRESETS.current()) || ''; } catch (_) { return ''; } }

  function ack(seq, ok, extra) {
    var o = { type: 'particle_ack', seq: seq | 0, ok: !!ok, t: Date.now() };
    if (extra) for (var k in extra) { if (Object.prototype.hasOwnProperty.call(extra, k)) o[k] = extra[k]; }
    post(o);
  }

  function applyNow(m) {
    var seq = (m.__seq | 0) || 0;
    var action = String(m.action || 'show').toLowerCase();
    var isShow = (action === 'show' || action === 'preset' || action === 'shape' || action === 'flip');
    var t0 = now();
    var r = null, err = '';
    try {
      r = window.PRESETS.onMessage(m);
    } catch (e) {
      err = (e && e.message) ? e.message : String(e);
    }
    var ms = Math.round(now() - t0);
    if (err) {
      log('ERR', '直连通道执行异常 seq=' + seq + ' ' + err);
      ack(seq, false, { error: err, ms: ms, preset: current() });
      return;
    }
    var ok = !r || r.ok !== false;
    // 复核：造型类 700ms 后必须处于 active；恢复类只认返回值（morph 退出需要时间）
    var waitMs = isShow ? 300 : 60;
    setTimeout(function () {
      var active = isActive(), cur = current();
      var good = ok;
      var extra = { preset: cur, active: active, ms: ms, paused: !!window.__JARVIS_PAUSED__, hidden: !!document.hidden };
      if (isShow) good = ok && active;
      // 【修复】字体守卫：show(text/clock) 在字体未就绪时返回 pending_font 且此时 active=false，
      // 但 PRESETS 已安排字体就绪后异步重试。这属于"指令已接受、正在异步排布"，不是失败。
      // 旧逻辑 good=ok&&active 会把每次冷启动的文字造型误判为失败，AI 据此说"摆好了但没成功"。
      // 这里回执成功并带 pending_font 标记，让原生/AI 如实说"字体加载中，马上排布"。
      if (r && r.pending_font) { good = true; extra.pending_font = true; }
      // WebGL 上下文丢失：状态虽然 active，但屏幕根本不会刷新 —— 这不是成功，必须如实上报
      if (window.__JARVIS_GL_LOST__) { good = false; extra.error = 'WebGL 上下文丢失，画面无法渲染（已触发自动恢复）'; extra.gl = 'lost'; }
      if (r && r.count) extra.count = r.count;
      if (r && r.error) extra.error = String(r.error);
      if (!good && !extra.error) extra.error = isShow ? ('执行后状态未生效 active=' + active) : '恢复未生效';
      log(good ? 'PARTICLE' : 'ERR', '直连 ' + action + ' ' + (good ? '✔ 确认成功' : '✘ 确认失败') +
        ' preset=' + cur + ' ' + ms + 'ms active=' + active + (extra.error ? ' err=' + extra.error : ''));
      ack(seq, good, extra);
    }, waitMs);
  }

  /** 原生直接调用（evaluateJavascript）。返回 'applied' / 'queued' / 'error'，便于日志对照。 */
  window.__JVApplyParticle = function (msg) {
    try {
      if (typeof msg === 'string') msg = JSON.parse(msg);
      msg = msg || {};
      if (!ready()) {
        Q.push({ m: msg, at: Date.now() });
        log('SYS', '直连通道：PRESETS 未就绪，指令入队 seq=' + (msg.__seq | 0) + ' 队列=' + Q.length);
        return 'queued';
      }
      applyNow(msg);
      return 'applied';
    } catch (e) {
      log('ERR', '__JVApplyParticle 异常: ' + (e && e.message ? e.message : e));
      try { ack((msg && msg.__seq) | 0, false, { error: 'JS 入口异常: ' + e }); } catch (_) {}
      return 'error';
    }
  };

  // 队列排空：PRESETS 一就绪立刻补发（根治"指令到了但脚本还没加载"的静默丢失）
  setInterval(function () {
    if (!Q.length) return;
    var t = Date.now();
    for (var i = Q.length - 1; i >= 0; i--) {
      if (t - Q[i].at > RETRY_MS) {
        ack(Q[i].m.__seq | 0, false, { error: 'PRESETS 超过 ' + Math.round(RETRY_MS / 1000) + 's 未就绪' });
        log('ERR', '排队指令超时丢弃 seq=' + (Q[i].m.__seq | 0));
        Q.splice(i, 1);
      }
    }
    if (!Q.length || !ready()) return;
    var q = Q.splice(0, Q.length);
    log('SYS', 'PRESETS 就绪，补发排队指令 ' + q.length + ' 条');
    for (var j = 0; j < q.length; j++) {
      try { applyNow(q[j].m); } catch (e) { log('ERR', '补发异常: ' + e); }
    }
  }, 100);

  // 心跳：让原生知道 HUD JS 活着、渲染器是否暂停/上下文是否丢失（设置页自检读它）
  setInterval(function () {
    post({
      type: 'particle_ping',
      presets: ready(),
      active: isActive(),
      paused: !!window.__JARVIS_PAUSED__,
      hidden: !!document.hidden,
      gl: window.__JARVIS_GL_LOST__ ? 'lost' : 'ok'
    });
  }, 3000);

  // 把 HUD 日志批量回传原生：即使 🐞 面板没打开，设置页也能复制完整时间线
  var pending = [];
  var hooked = false;
  function hookLog() {
    if (hooked || !window.JVLOG || typeof window.JVLOG.add !== 'function') return;
    try {
      var old = window.JVLOG.add;
      window.JVLOG.add = function (cat, msg) {
        try { old(cat, msg); } catch (_) {}
        try {
          pending.push({ c: String(cat || 'SYS'), m: String(msg == null ? '' : msg) });
          if (pending.length > 60) pending.splice(0, pending.length - 60);
        } catch (_) {}
      };
      hooked = true;
    } catch (_) {}
  }
  setInterval(function () {
    hookLog();
    if (!pending.length) return;
    var batch = pending.splice(0, pending.length);
    post({ type: 'jvlog', items: batch });
  }, 1200);

  // 状态变化立即上报（造型完成/恢复完成），原生据此判定"被自动关闭"
  var lastSig = '';
  setInterval(function () {
    try {
      var sig = (isActive() ? '1' : '0') + '|' + current();
      if (sig !== lastSig) {
        lastSig = sig;
        post({ type: 'particle_state', active: isActive(), preset: current() });
      }
    } catch (_) {}
  }, 500);
})();
