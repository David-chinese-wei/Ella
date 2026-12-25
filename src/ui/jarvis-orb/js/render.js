'use strict';
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95;
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
// 低性能版：bloom 分辨率减半（构造时给固定小尺寸，composer.setSize 覆盖前先降 bloom 内部 target）。
const isLow = (typeof lowPower !== 'undefined' && lowPower);
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), isLow ? 0.32 : 0.52, 0.42, isLow ? 1.0 : 0.88);
if (isLow) bloom.setSize(320, 180);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* 【嵌入透明舞台】保留 bloom 辉光的同时让黑底真正透明：
   UnrealBloom 的 blur shader 把 alpha 写死为 1 → 画布不透明。这里改写 OutputPass 的
   fragment shader：在全部颜色/色彩空间转换之后，用最终颜色亮度重建 alpha
   （暗部→0 透明，粒子/丝带→保留），并开启材质 transparent。
   这样 embed 画布既能透视到下方亮色页面，又完整保留与手机端一致的 bloom 辉光丝带。
   非 embed 的手机 HUD 不进入此分支，维持不透明深空观感。 */
if (typeof TRANSPARENT_STAGE !== 'undefined' && TRANSPARENT_STAGE) {
  const outPass = composer.passes[composer.passes.length - 1];
  const mat = outPass && outPass.material;
  if (mat && typeof mat.fragmentShader === 'string') {
    // 用亮度重建 alpha，插到 fragmentShader 最后一个 } 之前（main 函数收尾处）
    const inject = `
        /* alpha from luminance: dark background -> transparent, bright particles/ribbons -> opaque */
        float alb = max( gl_FragColor.r, max( gl_FragColor.g, gl_FragColor.b ) );
        gl_FragColor.a = smoothstep( 0.04, 0.30, alb );
    `;
    const pos = mat.fragmentShader.lastIndexOf('}');
    if (pos > 0) {
      mat.fragmentShader = mat.fragmentShader.slice(0, pos) + inject + mat.fragmentShader.slice(pos);
      mat.transparent = true;
      mat.needsUpdate = true;
    }
  }
}

/* 【嵌入透明舞台】EffectComposer 的 OutputPass 强制输出 alpha=1 → 画布变不透明黑底，
   即使 renderer.setClearColor(alpha=0) 也无效。embed 模式绕过 composer 直接渲染，
   获得真正透明画布（代价：无 bloom 辉光，但粒子 shader 本身发光仍清晰可见）。
   非 embed 的手机 HUD 继续走 composer，保留完整 bloom 深空观感。 */
window.__JARVIS_TRANSPARENT_STAGE__ = (typeof TRANSPARENT_STAGE !== 'undefined' && TRANSPARENT_STAGE);
window.__JARVIS_DIRECT_RENDER__ = () => { renderer.render(scene, camera); };

function resize() {
  // 【卡死修复】切到浏览器/其他 tab 时 HUD WebView 被 GONE，clientWidth/Height 会变成 0；
  // 若此刻触发 resize（横竖屏、窗口变化），aspect=0/0=NaN 会污染整个投影矩阵，
  // 切回 HUD 后不再触发 resize → 永久黑屏/卡死。钳制最小 1px 并保持上一次合法尺寸。
  let w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h || !isFinite(w) || !isFinite(h)) {
    w = (window.__JARVIS_LAST_W__ || canvas.width || 1);
    h = (window.__JARVIS_LAST_H__ || canvas.height || 1);
  }
  w = Math.max(2, Math.round(w)); h = Math.max(2, Math.round(h));
  window.__JARVIS_LAST_W__ = w; window.__JARVIS_LAST_H__ = h;
  renderer.setSize(w, h, false); composer.setSize(w, h);
  // composer.setSize 会重设 bloom 内部 target；低性能版压回半分辨率。
  if (isLow) bloom.setSize(Math.max(1, Math.round(w / 3)), Math.max(1, Math.round(h / 3)));
  camera.aspect = w / h;
  /* embed（Ella 左栏小卡片）拉近相机，让粒子球在小舞台里饱满，不再"好小"；
     手机版独立 HUD 保持原来的 9.5 / 7.2 深空构图。 */
  camera.position.z = (typeof TRANSPARENT_STAGE !== 'undefined' && TRANSPARENT_STAGE)
    ? (w / h < 1 ? 6.8 : 6.0)
    : (w / h < 1 ? 9.5 : 7.2);
  camera.updateProjectionMatrix();
  skyU.uRes.value.set(w, h);
}
addEventListener('resize', resize); resize();
// 供 native 切回 HUD 时强制重算（WebView 从 GONE 恢复不必然触发 resize 事件）
window.__JARVIS_FORCE_RESIZE__ = resize;

/* drag to rotate, click to talk */
let drag = null, rotV = { x: 0, y: 0 }, target = { x: 0, y: 0 }, mouse = { x: 0, y: 0 };
canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; canvas.setPointerCapture(e.pointerId); canvas.classList.add('dragging'); });
canvas.addEventListener('pointermove', e => {
  mouse.x = e.clientX / innerWidth - 0.5; mouse.y = e.clientY / innerHeight - 0.5;
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved += Math.abs(dx) + Math.abs(dy);
  rotV.y += dx * 0.0009; rotV.x += dy * 0.0009; drag.x = e.clientX; drag.y = e.clientY;
});
canvas.addEventListener('pointerup', e => {
  canvas.classList.remove('dragging');
  // 【幽灵输入修复】旧逻辑：在画布中心 32% 半径内单击就 toggleListen() 启动聆听。
  // 而画布 fixed 铺满全屏，用户几乎点哪里都落在这个大圆内，于是没点任何按钮也会突然开始收音并发送内容。
  // 现在画布只负责拖动旋转，绝不由单击触发语音；语音只通过明确的麦克风按钮/输入框发起。
  drag = null;
});
