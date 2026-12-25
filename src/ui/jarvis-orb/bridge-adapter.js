/* Jarvis HUD <-> native bridge adapter (Android / HarmonyOS).
   The original HUD's live.js hardcodes `new WebSocket('ws://127.0.0.1:8765')`.
   On-device there is no such server — we replace WebSocket with a shim that talks
   to the injected native object `window.JarvisBridge`.

   - HUD -> native: liveSend(obj) -> socket.send(json) -> JarvisBridge.post(json)
     (type 'text' is also forwarded to sendText() for the main chat path).
   - native -> HUD: native calls window.onJarvis(json) -> shim dispatches onmessage,
     which live.js routes to ONBOARD.msg / state / subtitle / etc.
*/
'use strict';
(function () {
  if (!window.JarvisBridge) {
    // Plain-browser preview without the native shell: keep demo mode untouched.
    return;
  }
  var NativeWS = window.WebSocket;
  var pending = [];

  function dispatch(data) {
    var s = window.__jarvisSocket;
    if (s && s.onmessage) s.onmessage({ data: data });
    else pending.push(data);
  }
  // 【修复 AI 粒子命令偶发丢失】业务 JS 是动态注入的，native emit 可能在
  // socket 已建立但 live.js 的 onmessage 尚未绑定时到达——这时消息进 pending
  // 却再也不会被 flush。持续重试，确保晚绑定的 onmessage 也能拿到排队消息。
  setInterval(function () {
    if (!pending.length) return;
    var s = window.__jarvisSocket;
    if (s && s.onmessage) {
      var q = pending.splice(0, pending.length);
      for (var i = 0; i < q.length; i++) {
        try { s.onmessage({ data: q[i] }); } catch (e) {}
      }
    }
  }, 120);

  function BridgeSocket(url) {
    this.readyState = 0;
    this.onopen = null;
    this.onclose = null;
    this.onerror = null;
    this.onmessage = null;
    var self = this;
    setTimeout(function () {
      self.readyState = 1;
      if (!window.__jarvisSocket) window.__jarvisSocket = self;
      if (self.onopen) self.onopen({ target: self });
      document.body.dataset.live = '1';
      // Ask native for LLM config so the "接入大脑" panel can populate.
      try { window.JarvisBridge.post('{"type":"llm_status"}'); } catch (e) {}
      // Flush any native messages that arrived before the socket opened.
      while (pending.length) { var d = pending.shift(); if (self.onmessage) self.onmessage({ data: d }); }
    }, 60);
  }
  BridgeSocket.prototype.send = function (data) {
    var raw = typeof data === 'string' ? data : JSON.stringify(data);
    var msg;
    try { msg = JSON.parse(raw); } catch (e) { return; }
    // Forward EVERY message type to native (llm_status/llm_models/llm_test/
    // llm_save/brain_prompt/interrupt/listen/text...). Native decides handling.
    try {
      if (typeof window.JarvisBridge.post === 'function') {
        window.JarvisBridge.post(raw);
      } else if (msg.type === 'text' && typeof window.JarvisBridge.sendText === 'function') {
        window.JarvisBridge.sendText(msg.text);   // legacy fallback
      }
    } catch (e) { console.error('[JarvisBridge] post failed', e); }
  };
  BridgeSocket.prototype.close = function () {
    this.readyState = 3;
    if (this.onclose) this.onclose({});
  };
  Object.defineProperty(BridgeSocket.prototype, 'CONNECTING', { value: 0 });
  Object.defineProperty(BridgeSocket.prototype, 'OPEN', { value: 1 });
  Object.defineProperty(BridgeSocket.prototype, 'CLOSING', { value: 2 });
  Object.defineProperty(BridgeSocket.prototype, 'CLOSED', { value: 3 });

  // Replace the global WebSocket only for the HUD's voice-service URL.
  window.WebSocket = function (url, protocols) {
    if (typeof url === 'string' && url.indexOf('8765') >= 0) return new BridgeSocket(url);
    return new NativeWS(url, protocols);
  };

  // Native pushes events here (called by HudView.emit()).
  window.onJarvis = function (json) {
    dispatch(typeof json === 'string' ? json : JSON.stringify(json));
  };

  window.__JARVIS_NATIVE__ = true;
})();
