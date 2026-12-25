'use strict';
/* state targets */
const STATES = {
  boot: { speed: 0.3, turb: 0.22, expand: 1, bright: 1.0, warm: 0.5, bloom: 0.4 },
  idle: { speed: 0.3, turb: 0.22, expand: 1, bright: 1.0, warm: 0.5, bloom: 0.4 },
  listening: { speed: 0.2, turb: 0.12, expand: 0.94, bright: 1.25, warm: 0.25, bloom: 0.55 },
  thinking: { speed: 0.45, turb: 0.3, expand: 1.0, bright: 1.15, warm: 0.8, bloom: 0.5, mob: 1 },
  speaking: { speed: 0.3, turb: 0.18, expand: 1, bright: 1.08, warm: 0.5, bloom: 0.45, mob: 1 }
};
let state = 'boot';
/* 【独立粒子云窗口·回话形态】父窗口（embed 宿主）通过 postMessage 下发语音状态，
   embed.js 调这个 setter 把 state 切到 thinking/speaking → STATES[state].mob=1 →
   uMob 缓动到 1 → 纤维收拢成莫比乌斯带。idle/listening 则释放回常驻云。
   与 interaction.js 的 setState 并存但不带 UI 副作用（embed 精简模式无 talk-ui）。 */
window.__JARVIS_SET_STATE__ = function (s) {
  state = (s === 'listening' || s === 'thinking' || s === 'speaking') ? s : 'idle';
  try { if (document.body) document.body.dataset.state = state; } catch (_) {}
};
window.__JARVIS_GET_STATE__ = function () { return state; };
const clock = new THREE.Clock(); let simT = 0; let speakEnv = 0;
/* 【语音律动升级】把原来机械的 sin*sin 抖动换成有抑扬顿挫的复合能量包络。
   四层叠加模拟真实说话的声学特征：
     - 呼吸基底（慢，~0.75Hz）：句子之间的起伏，永远有一层柔和的底噪
     - 音节脉冲（中，~3.3Hz，取绝对值形成一个个"鼓包"）：每个字的重拍
     - 重音门控（~1.3Hz，平方更陡）：让部分音节更重、部分更轻，产生强弱对比
     - 泛音细节（快，~8Hz + 抖动相位）：声带细密纹理
   各频率取非整数倍，避免周期对齐带来的机械循环感。返回值 0..1。 */
function voiceEnvelope(t) {
  const breath   = 0.5 + 0.5 * Math.sin(t * 0.75 - 0.3);
  const syllable = Math.abs(Math.sin(t * 3.3 + 0.4));
  const stress   = Math.pow(0.5 + 0.5 * Math.sin(t * 1.27 + 1.1), 2);
  const detail   = 0.5 + 0.5 * Math.sin(t * 8.1 + Math.sin(t * 2.2) * 1.3);
  const e = breath * 0.30 + syllable * stress * 0.52 + detail * 0.18;
  return e < 0 ? 0 : (e > 1 ? 1 : e);
}
const tmp = new THREE.Vector3();
function lerp(a, b, t) { return a + (b - a) * t; }
let staticTick = 0;          // 静态模式下的低频渲染计数
let lowTick = 0;             // 低性能版动态模式下的降频计数
let lastStateForStatic = ''; // 状态变化时强制重绘一帧
function particlesOn() { return window.__JARVIS_PARTICLES__ !== false; }

/* HUD 渲染最高帧率上限（默认 24，档位 15/24/30/60）。
   这只是「上限」：rAF 仍逐帧驱动，但两帧渲染间隔不足 1/fps 时跳过本帧，
   因此实际帧率只可能低于或等于上限，不会更高——低端机达不到上限也无所谓。
   Native 通过 JarvisBridge.getHudFpsCap() 在启动时提供初值，
   设置页切换档位时用 __JARVIS_SET_FPS_CAP__(n) 实时生效。*/
let fpsCap = 24;
let lastRenderAt = 0;  // 上次真正渲染的时间戳（performance.now()，毫秒）
try {
  if (window.JarvisBridge && typeof JarvisBridge.getHudFpsCap === 'function') {
    const c = JarvisBridge.getHudFpsCap();
    if ([15, 24, 30, 60].indexOf(c) >= 0) fpsCap = c;
  }
} catch (_) {}
window.__JARVIS_SET_FPS_CAP__ = function (n) {
  if ([15, 24, 30, 60].indexOf(n) >= 0) { fpsCap = n; lastRenderAt = 0; }
};

/* Native 在切走 HUD 标签时调用 __JARVIS_SET_PAUSED__(true) 暂停 3D 渲染，
   彻底释放 CPU/GPU（否则后台 WebView 满帧渲染会拖慢整个 App 的点击响应，
   在低内存机型上还会因显存/内存压力导致闪退）。切回 HUD 时恢复。 */
window.__JARVIS_PAUSED__ = false;
window.__JARVIS_SET_PAUSED__ = function (p) {
  const wasPaused = window.__JARVIS_PAUSED__;
  window.__JARVIS_PAUSED__ = !!p;
  if (wasPaused && !p) {
    // 从浏览器等 tab 切回：1) 丢弃累积时间避免跳跃；2) 强制重算尺寸（WebView 从 GONE
    // 恢复时 clientWidth 曾为 0，投影矩阵可能被 NaN 污染）；3) 确保帧循环还活着。
    clock.getDelta(); lastRenderAt = 0;
    try { if (window.__JARVIS_FORCE_RESIZE__) window.__JARVIS_FORCE_RESIZE__(); } catch (_) {}
    // 【卡死自愈】若暂停期间 rAF 链意外断掉，这里主动续一帧，杜绝黑屏不恢复。
    try { if ((performance.now() - lastFrameAt) > 1200) requestAnimationFrame(frame); } catch (_) {}
    try { if (window.JVLOG) window.JVLOG.add('SYS', 'HUD 渲染恢复（从后台 tab 切回）'); } catch (_) {}
  }
};

let frameErrCount = 0;   // 帧内异常计数：真机上"整屏不再更新"往往是某帧起持续抛异常
let lastFrameAt = (typeof performance !== 'undefined' ? performance.now() : Date.now());  // 心跳：最后一帧时间戳
function frame() {
  lastFrameAt = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  // 暂停时只保留极低频的空转（约 4fps），不推进动画、不做任何 WebGL 渲染。
  if (window.__JARVIS_PAUSED__) { setTimeout(() => requestAnimationFrame(frame), 250); return; }
  // 【最后防线】无论本帧内部发生任何异常，都保证下一帧被调度，绝不整屏冻结。
  try {
  return frameBody();
  } catch (e) {
    frameErrCount++;
    // 每 60 次记一条，既能看到"持续异常"，又不会被日志刷屏
    if (frameErrCount % 60 === 1) {
      try { if (window.JVLOG) window.JVLOG.add('ERR', '渲染帧异常 #' + frameErrCount + ': ' + (e && e.message ? e.message : e)); } catch (_) {}
      console.warn('frame error', e);
    }
    requestAnimationFrame(frame);
  }
}
function frameBody() {
  // 帧率上限节流：间隔不足则跳过，但 clock 不 getDelta，时间累加到下一帧一起推进，
  // 动画速度因此与帧率无关，始终按真实时间流畅演进。
  const now = performance.now();
  const minGap = 1000 / fpsCap;
  if (lastRenderAt && (now - lastRenderAt) < minGap - 1) { requestAnimationFrame(frame); return; }
  lastRenderAt = now;
  const dt = Math.min(clock.getDelta(), Math.max(0.05, minGap / 1000 * 1.5));
  const on = particlesOn();
  // 静态模式：冻结动画时间推进，dt 视作 0，粒子/均匀量不再变化。
  const mdt = on ? dt : 0;
  const S = STATES[state]; const f = 1 - Math.pow(0.04, mdt);
  U.uSpeed.value = lerp(U.uSpeed.value, S.speed * (reduced ? 0.3 : 1), f);
  U.uPhase.value += U.uSpeed.value * mdt;
  U.uRoll.value += mdt * 0.12 * (reduced ? 0.3 : 1);
  U.uMob.value = lerp(U.uMob.value, S.mob || 0, 1 - Math.pow(0.25, mdt));   /* ~1.5 s to gather or release */
  U.uTurb.value = lerp(U.uTurb.value, S.turb, f);
  U.uExpand.value = lerp(U.uExpand.value, S.expand, state === 'boot' ? 1 - Math.pow(0.25, mdt) : f);
  U.uBright.value = lerp(U.uBright.value, S.bright, f);
  U.uWarm.value = lerp(U.uWarm.value, S.warm, f * 0.6);
  bloom.strength = lerp(bloom.strength, S.bloom, f);
  // embed 透明舞台无深色底衬托，bloom 过强会让丝带加法过曝发白；适度降低保留蓝橙本色
  if (window.__JARVIS_TRANSPARENT_STAGE__) bloom.strength *= 0.45;
  const t = simT;
  /* 【真实音频驱动跳动】优先用父窗口经桥接推来的 TTS 实时音量（voice-core.js 的
     readTTSVol RMS，即残存Ella识别逻辑），让粒子云随真实语音起伏跳动；
     仅当没有音频源（独立 HUD / 预览）时才回退到数学包络 voiceEnvelope。
     音量带时间戳：200ms 内视为新鲜，超时说明桥接停推，回退包络避免卡在定值。 */
  const A = window.__JARVIS_AUDIO_LEVEL__;
  const audioFresh = A && (Date.now() - A.at < 200);
  if (state === 'speaking') {
    speakEnv = audioFresh ? Math.min(1, Math.max(0, A.level)) : voiceEnvelope(t);
  } else {
    speakEnv = 0;
  }
  // 音乐鼓点：面板未显示时也让常驻粒子云随节拍律动（面板自身粒子跳动由 music.js shader 处理）
  let beatPulse = 0;
  if (typeof MUSIC !== 'undefined' && MUSIC && MUSIC.beatPulse) { try { beatPulse = MUSIC.beatPulse(); } catch (_) {} }
  const vibTarget = Math.min(1, Math.max(speakEnv, beatPulse));
  // 跟随速度：音乐鼓点要跟拍（快），语音包络要柔和平滑（慢），离场更慢让跳动自然消散。
  const vibFollow = beatPulse > 0 ? 0.6 : (state === 'speaking' ? 0.22 : 0.10);
  U.uVib.value = lerp(U.uVib.value, vibTarget, vibFollow);
  simT += mdt; U.uTime.value = simT;

  // 【两套独立】AI 造型激活时，把拖动增量转发给造型层的独立枢轴（3D 拖动旋转），
  // 常驻云虽已隐藏但其 target 继续沿用同一 rotV，停止造型后视角连续，不会跳变。
  if (typeof PRESETS !== 'undefined' && PRESETS && PRESETS.isActive && PRESETS.isActive()) {
    if (Math.abs(rotV.x) > 1e-6 || Math.abs(rotV.y) > 1e-6) {
      try { PRESETS.dragRot(rotV.y, rotV.x); } catch (_) {}
    }
  }
  rotV.x *= 0.93; rotV.y *= 0.93;
  SHIPYAW += rotV.y; target.y += rotV.y + (on ? (reduced ? 0.0002 : 0.0011) : 0) * (state === 'thinking' ? 1.4 : 1); target.x += rotV.x;
  target.x *= 0.995;
  core.rotation.z = fibers.rotation.z = target.y * 0.6; world.rotation.y = Math.sin(target.y * 0.5) * 0.35; world.rotation.x = -1.08 + target.x; world.rotation.z = 0.35;
  camera.position.x = lerp(camera.position.x, mouse.x * 0.35, 0.03);
  camera.position.y = lerp(camera.position.y, -mouse.y * 0.25, 0.03);
  camera.lookAt(0, -0.28, 0);

  const rp = rpG.attributes.position.array;
  rainSeeds.forEach((r, i) => { const y = r.top - ((r.o + simT * r.sp * 0.25) % 1) * r.h; rp[i * 3] = r.x; rp[i * 3 + 1] = y; rp[i * 3 + 2] = r.z; });
  rpG.attributes.position.needsUpdate = true;

  const w = canvas.clientWidth, h = canvas.clientHeight;
  nodes.forEach((n, i) => {
    n.a += n.sp * mdt * (state === 'thinking' ? 1.5 : 1);
    n.m.position.set(Math.cos(n.a) * n.rx, Math.sin(n.a) * n.ry, 0);
    n.m.getWorldPosition(tmp); tmp.project(camera);
    const s = labels[i];
    s.style.left = ((tmp.x + 1) / 2 * w) + 'px'; s.style.top = ((1 - tmp.y) / 2 * h) + 'px';
    s.style.opacity = tmp.z < 1 ? '.9' : '0';
    if (i === 1) {
      const rr = routeCv.getBoundingClientRect(); const ex = rr.left + routePts[0][0] * rr.width, ey = rr.top + routePts[0][1] * rr.height;
      const sx = (tmp.x + 1) / 2 * w, sy = (1 - tmp.y) / 2 * h;
      if (rr.width > 0 && innerWidth > 900 && tmp.z < 1 && sx < ex) { linkDash = (linkDash + dt * 40) % 400; linkPath.setAttribute('d', `M${sx},${sy} C${(sx + ex) / 2},${sy} ${(sx + ex) / 2},${ey} ${ex},${ey}`); linkPath.setAttribute('stroke-dasharray', '2 6'); linkPath.setAttribute('stroke-dashoffset', String(-linkDash)); linkPath.style.opacity = '1'; }
      else linkPath.style.opacity = '0';
    }
  });
  orbits.rotation.z += mdt * 0.01;
  // 【渲染循环健壮性】每个子模块帧函数独立 try/catch：真机上任一模块抛异常，
  // 绝不能中断整个 frame()——否则 composer.render() 与 rAF 都不再执行，
  // 表现就是「所有粒子云绘制全部失败 / 互斥状态不更新」的整屏冻结。
  const safeFrame = (fn, label) => { try { fn(); } catch (e) { /* 单模块异常降级，不影响主循环 */ } };
  safeFrame(() => holoFrame(mdt, w, h), 'holo');
  safeFrame(() => machFrame(mdt, w, h), 'mach');
  if (SHIP) safeFrame(() => SHIP.frame(mdt, w, h), 'ship');
  if (RD) safeFrame(() => RD.frame(mdt, w, h), 'rd');
  if (OP) safeFrame(() => OP.frame(mdt, w, h), 'op');
  if (EW) safeFrame(() => EW.frame(mdt), 'ew');
  safeFrame(() => demoFrame(), 'demo');
  safeFrame(() => { if (typeof PRESETS !== 'undefined' && PRESETS) PRESETS.frame(mdt); }, 'presets');   /* AI 粒子造型 morph */
  safeFrame(() => { if (typeof MUSIC !== 'undefined' && MUSIC) MUSIC.frame(mdt); }, 'music');          /* 音乐粒子面板淡入淡出 */
  // 【互斥修复】AI 造型激活时跳过皮肤中心内容的每帧渲染——它的 frame 里
  // grp.visible=g>0.02 会把 setHostVisible(false) 的隐藏覆盖回来，导致
  // "AI 云显示时常驻中心内容仍叠加"。恢复造型后标志清除，皮肤正常渲染。
  safeFrame(() => { if (SK.core && !window.__JARVIS_PRESET_ACTIVE__) SK.core.frame(mdt); }, 'skin');   /* skins: a skin's own centrepiece */
  /* 粒子云静态模式：仍低频重绘以维持画面与状态切换，但大幅省算力。
     动态模式保持原逻辑（含 earth wall 的隔帧优化）。 */
  let doRender;
  if (on) {
    doRender = !window.EM_ON && !(EW && EW.live() && EW.state.appear >= 1 && (frameOdd = !frameOdd));
    // 帧率现在由顶部 fpsCap 统一限速（默认 24，档位 15/24/30/60），
    // 不再对低性能版额外隔帧——否则 15fps 档会被再砍半成 7.5fps，档位语义失真。
    // 低性能版的降质（DPR/粒子数/bloom）仍由 lowPower 在 core.js/render.js 中负责。
  } else {
    staticTick++;
    const stateChanged = state !== lastStateForStatic;
    doRender = stateChanged || (staticTick % 8 === 0);   // 状态切换立即重绘，否则每 8 帧一次
    if (stateChanged) lastStateForStatic = state;
  }
  if (doRender) {
    // embed 透明舞台：必须绕过 composer。EffectComposer 的 OutputPass 会把
    // alpha 写死为 1，bloom 的 blur shader 同样输出不透明，导致画布变黑底/白底
    // （换造型后尤其明显）。renderer.setClearColor(alpha=0) 已就位，直接渲染
    // 得到确定透明画布：暗部 alpha=0 透视到底层，粒子本身不透明照常可见。
    // 代价：embed 下失去 bloom 辉光，但粒子 shader 自发色仍清晰。
    // 非 embed 的手机版 HUD 继续走 composer，保留完整深空观感。
    if (window.__JARVIS_TRANSPARENT_STAGE__ && typeof window.__JARVIS_DIRECT_RENDER__ === 'function') {
      window.__JARVIS_DIRECT_RENDER__();
    } else {
      composer.render();
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/* 【卡死看门狗】真机上偶发"操作浏览器返回后 HUD 黑屏不动"：rAF 链因 WebGL 上下文丢失、
   切 tab 时序或某帧抛异常而中断。每 1.5s 检查一次心跳：非暂停状态下超过 2.5s 没有帧，
   就主动续帧并尝试恢复 WebGL 上下文/重算尺寸。正常时零开销，只在真卡死时介入。 */
setInterval(function () {
  if (window.__JARVIS_PAUSED__) return;
  const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  if (now - lastFrameAt < 2500) return;
  lastFrameAt = now;   // 先更新时间戳，避免续帧失败时重复刷日志
  try { if (window.__JARVIS_FORCE_RESIZE__) window.__JARVIS_FORCE_RESIZE__(); } catch (_) {}
  try { if (window.JVLOG) window.JVLOG.add('ERR', '帧循环看门狗：检测到 rAF 停摆>2.5s，已续帧自愈'); } catch (_) {}
  requestAnimationFrame(frame);
}, 1500);
