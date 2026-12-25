'use strict';
/* <<presets · AI 可编排的粒子云造型系统
 * 设计：独立粒子层（不碰主粒子云 core.js 的 shader），CPU 写 position，逐帧 morph。
 *   - from[]：粒子出发位置（当前球状分布 / 上一次造型）
 *   - home[]：目标造型位置（由预设函数程序化生成）
 *   - 每个粒子沿自己的直线 from→home，用 seed 错峰 + 分段匀速推进，形成"粒子流排布"。
 *   - 恢复：反向 morph 回球状，再淡出本层、淡入主粒子云。
 * 数据源：内置 JS 预设库（离线可用）；AI 通过后端端口 → JarvisBridge.emit(type:'particle') 触发。
 */
(function () {
  if (window.__JARVIS_PRESETS__) return;

  // ---- 基础工具 ----
  const PI = Math.PI, TAU = PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  // 可复现随机（同一预设每次形状一致，仅粒子身份分配抖动）
  function mulberry(seed) { let t = seed >>> 0; return function () { t += 0x6D2B79F5; let r = Math.imul(t ^ t >>> 15, 1 | t); r ^= r + Math.imul(r ^ r >>> 7, 61 | r); return ((r ^ r >>> 14) >>> 0) / 4294967296; }; }
  // 时钟翻页用：sampleText 采样时记录每个粒子归属的字符位（HH:MM 逐位翻页）
  let clockSlots = null;

  // ---- 内置中文字体 ----
  // 真机 WebView 的 system-ui/sans-serif 回退字体多不含中文字形，fillText 会画出空白，
  // 导致文字预设采样不到任何像素。HUD 随包内置 Noto Sans CJK SC（JarvisCN），
  // 这里在模块加载即预热加载，确保 AI 调用文字/时钟预设时字形已就绪。
  // 【字库统一】JarvisAll 是合并后的单一全字形字库（大小写英文/中/日/韩/阿/泰/天城/俄/希腊），
  // 无 unicode-range 分片——彻底消除真机 WebView 上分片字体加载竞态导致的"缺字/缺大小写"。
  const CN_FONT = 'JarvisAll';
  const CN_STACK = "'JarvisAll','JarvisCN','JarvisIntl','Noto Sans CJK SC','PingFang SC','Microsoft YaHei',sans-serif";
  const PREHEAT = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789欢迎回家随时待命粒子云音乐浏览器设置안녕하세요مرحباสวัสดีनमस्तेПриветΩ';
  try {
    if (document.fonts && document.fonts.load) {
      document.fonts.load('700 118px ' + CN_FONT, PREHEAT);
      document.fonts.load('400 118px ' + CN_FONT, PREHEAT);
    }
  } catch (_) {}
  function fontReady() {
    try { return !document.fonts || !document.fonts.check || document.fonts.check('700 118px ' + CN_FONT, '字Aa'); }
    catch (_) { return true; }
  }

  // 球坐标工具
  const sphere = (u, v, r) => {
    const th = u * TAU, ph = Math.acos(2 * v - 1);
    return [r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th)];
  };

  // ---- 预设库：每个函数 (n, R) => Float32Array(n*3)，R 为场景半径基准 ----
  // 约定：造型居中于原点，尺度约 ±R，符合主粒子云 (~1.2) 的视觉量级。
  const PRESETS = {
    sphere: {
      zh: '球体', en: 'SPHERE',
      build: (n, R, rng) => { const a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const p = sphere(rng(), rng(), R * (0.85 + rng() * 0.15)); a.set(p, i * 3); } return a; }
    },
    ring: {
      zh: '星环', en: 'RING',
      build: (n, R, rng) => { const a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const th = rng() * TAU, rr = R * (0.82 + rng() * 0.3), tube = R * 0.06 * rng(); a[i * 3] = Math.cos(th) * rr + rand(-tube, tube); a[i * 3 + 1] = Math.sin(th) * rr * 0.96 + rand(-tube, tube); a[i * 3 + 2] = rand(-tube, tube); } return a; }
    },
    helix: {
      zh: '螺旋', en: 'HELIX',
      build: (n, R, rng) => { const a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const t = i / n, turns = 5, th = t * TAU * turns, rad = R * (0.35 + 0.55 * t); a[i * 3] = Math.cos(th) * rad + rand(-0.02, 0.02); a[i * 3 + 1] = (t - 0.5) * R * 1.9; a[i * 3 + 2] = Math.sin(th) * rad + rand(-0.02, 0.02); } return a; }
    },
    torus: {
      zh: '环面', en: 'TORUS',
      build: (n, R, rng) => { const a = new Float32Array(n * 3), r1 = R * 0.72, r2 = R * 0.26; for (let i = 0; i < n; i++) { const u = rng() * TAU, v = rng() * TAU; a[i * 3] = (r1 + r2 * Math.cos(v)) * Math.cos(u); a[i * 3 + 1] = r2 * Math.sin(v); a[i * 3 + 2] = (r1 + r2 * Math.cos(v)) * Math.sin(u); } return a; }
    },
    cone: {
      zh: '圆锥', en: 'CONE',
      build: (n, R, rng) => { const a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const h = rng(), rad = R * (1 - h) * 0.9, th = rng() * TAU; a[i * 3] = Math.cos(th) * rad; a[i * 3 + 1] = (h - 0.5) * R * 1.8; a[i * 3 + 2] = Math.sin(th) * rad; } return a; }
    },
    heart: {
      zh: '心形', en: 'HEART',
      build: (n, R, rng) => {
        const a = new Float32Array(n * 3);
        // 【观感修复】旧版在心形隐函数 (x²+9y²/4-1)³-x²y³/8≤0 的**内部均匀撒点**，
        // 该区域的轮廓接近胖椭圆，粒子填满后看起来就是一团/四叶草，完全没有心形辨识度。
        // 改为沿经典心形参数曲线做薄壳采样，粒子勾出清晰边缘（尖头朝下、上方双瓣）。
        for (let i = 0; i < n; i++) {
          const t = rng() * TAU, s = Math.sin(t);
          let x = 16 * s * s * s;
          let y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
          const k = 1 + (rng() * 2 - 1) * 0.055;       // 轮廓附近 ±5.5% 厚度，形成粒子带而非一条线
          x *= k; y *= k;
          a[i * 3] = x / 17 * R * 1.15;
          a[i * 3 + 1] = y / 17 * R * 1.15;
          a[i * 3 + 2] = (rng() * 2 - 1) * R * 0.10 * (0.4 + Math.abs(x) / 17);
        }
        return a;
      }
    },
    helixDna: {
      zh: 'DNA双螺旋', en: 'DNA',
      build: (n, R, rng) => {
        const a = new Float32Array(n * 3), half = Math.floor(n / 2);
        for (let i = 0; i < n; i++) {
          const strand = i < half ? 0 : 1, t = (i % half) / half, th = t * TAU * 4 + strand * PI;
          const rad = R * 0.42, rung = rng() < 0.18 ? rand(-1, 1) : 1; // 18% 做横档
          a[i * 3] = Math.cos(th) * rad * rung; a[i * 3 + 1] = (t - 0.5) * R * 1.9; a[i * 3 + 2] = Math.sin(th) * rad * rung;
        }
        return a;
      }
    },
    galaxy: {
      zh: '星系', en: 'GALAXY',
      build: (n, R, rng) => {
        const a = new Float32Array(n * 3), arms = 4;
        for (let i = 0; i < n; i++) {
          const arm = i % arms, t = Math.pow(rng(), 0.55), rad = t * R * 1.15;
          const spin = arm / arms * TAU + t * 3.2, spread = (rng() - 0.5) * (0.35 + t * 0.5);
          a[i * 3] = Math.cos(spin) * rad + Math.cos(spin + PI / 2) * spread * R;
          a[i * 3 + 1] = (rng() - 0.5) * R * 0.14 * (1 - t);
          a[i * 3 + 2] = Math.sin(spin) * rad + Math.sin(spin + PI / 2) * spread * R;
        }
        return a;
      }
    },
    cube: {
      zh: '立方体', en: 'CUBE',
      build: (n, R, rng) => {
        const a = new Float32Array(n * 3), s = R * 0.8, face = i => i % 6;
        for (let i = 0; i < n; i++) {
          const u = rand(-s, s), v = rand(-s, s), f = face(i);
          const p = f === 0 ? [u, v, s] : f === 1 ? [u, v, -s] : f === 2 ? [u, s, v] : f === 3 ? [u, -s, v] : f === 4 ? [s, u, v] : [-s, u, v];
          a.set(p, i * 3);
        }
        return a;
      }
    },
    rocket: {
      zh: '火箭', en: 'ROCKET',
      build: (n, R, rng) => {
        // 程序化火箭：箭体(圆柱) + 锥头 + 3 尾翼 + 尾焰；按表面积权重分配点
        const a = new Float32Array(n * 3), H = R * 1.55, rad = R * 0.26;
        for (let i = 0; i < n; i++) {
          const r = rng();
          if (r < 0.5) {            // 箭体
            const th = rng() * TAU, y = rand(-H * 0.5, H * 0.18);
            a[i * 3] = Math.cos(th) * rad; a[i * 3 + 1] = y; a[i * 3 + 2] = Math.sin(th) * rad;
          } else if (r < 0.68) {    // 锥头
            const t = rng(), rr = rad * (1 - t), th = rng() * TAU;
            a[i * 3] = Math.cos(th) * rr; a[i * 3 + 1] = H * 0.18 + t * R * 0.55; a[i * 3 + 2] = Math.sin(th) * rr;
          } else if (r < 0.88) {    // 3 尾翼
            const w = i % 3 * TAU / 3, t = rng(), finH = H * 0.34 * t, reach = rad + (R * 0.34) * rng();
            a[i * 3] = Math.cos(w) * reach; a[i * 3 + 1] = -H * 0.5 + finH; a[i * 3 + 2] = Math.sin(w) * reach;
          } else {                  // 尾焰
            const t = rng(), th = rng() * TAU, rr = rad * (0.5 - t * 0.4);
            a[i * 3] = Math.cos(th) * rr; a[i * 3 + 1] = -H * 0.5 - t * R * 0.6; a[i * 3 + 2] = Math.sin(th) * rr;
          }
        }
        return a;
      }
    },
    text: {
      zh: '文字', en: 'TEXT',
      // 参数 text/phrase 由 AI 指定；离屏 canvas 取样，中文用系统字体栈，长文本自适应缩放
      build: (n, R, rng, opts) => {
        let str = (opts && opts.text) || 'JARVIS';
        if (opts && opts.phrase && PHRASES[opts.phrase]) str = PHRASES[opts.phrase];
        return sampleText(str, n, R, rng, opts);
      }
    },
    clock: {
      zh: '时钟', en: 'CLOCK',
      // 粒子摆出当前 HH:MM(:SS)。用 flipClock() 逐位翻页刷新（普通 show 仅作首次摆出）
      build: (n, R, rng, opts) => {
        const str = clockString(opts && opts.seconds);
        const a = sampleText(str, n, R, rng, { big: true, captureSlots: true });
        ST.clockSlots = clockSlots;   // sampleText 采样时填充：每个粒子属于第几个字符位
        ST.clockStr = str;
        return a;
      }
    }
  };

  // 内置文案预设库：AI 传 phrase 键或中文都能命中；也作为 /list 的 phrases 字段暴露
  const PHRASES = {
    'welcome': '欢迎回家', '欢迎回家': '欢迎回家', '欢迎': '欢迎回家',
    'standby': '随时待命', '待命': '随时待命', '随时待命': '随时待命',
    'hello': '你好', 'hi': '你好', '你好': '你好', '你好呀': '你好呀',
    'bye': '再见', '再见': '再见', '晚安': '晚安', 'goodnight': '晚安',
    'jarvis': 'JARVIS', '贾维斯': 'JARVIS', '代号': 'JARVIS',
    'thinking': '思考中', '思考中': '思考中', '收到': '收到', 'ok': '收到',
    'love': 'I ♥ U', '爱你': 'I ♥ U', '情人节': 'I ♥ U',
    'coffee': '☕', '咖啡': '☕', '加油': '加油', '冲': '加油'
  };

  /**
   * 通用文字→点云采样：离屏 canvas fillText + getImageData 取像素。
   * - 字体栈含中文字体，中文不再依赖单一 monospace 回退
   * - 长文本按 measureText 自适应缩小字号，避免裁切
   * - big=true 用更宽画布（时钟数字）
   */
  function sampleText(str, n, R, rng, opts) {
    opts = opts || {};
    str = String(str || 'JARVIS');
    // 【多行支持】按 \n 拆行；过滤 emoji（粒子采样画不出彩色 emoji，会变空洞/结块）；
    // 限 8 行 / 每行 24 字。闹钟清单等多行内容因此可以逐行清晰排布。
    let lines = str.split(/\r?\n/).map(s => s.replace(/[\u2600-\u27BF]|[\uD83C-\uDBFF][\uDC00-\uDFFF]/g, '').trim()).filter(s => s.length > 0);
    if (!lines.length) lines = ['JARVIS'];
    lines = lines.slice(0, 8).map(s => s.slice(0, 24));
    const multi = lines.length > 1;
    const W = opts.big ? 640 : 720;
    // 多行时按行加高画布，保证所有行都被采样；单行沿用原 200 高（clock / 欢迎词行为不变）
    const H = multi ? Math.max(200, lines.length * 84) : (opts.big ? 200 : 200);
    const cvs = document.createElement('canvas'); cvs.width = W; cvs.height = H;
    const x = cvs.getContext('2d');
    const stack = CN_STACK;
    const maxW = W * 0.92;
    let fs;
    if (!multi) {
      // ---- 原单行逻辑，保持完全不变 ----
      fs = opts.big ? 150 : 118;
      x.font = 'bold ' + fs + 'px ' + stack;
      let w = x.measureText(lines[0]).width;
      if (w > maxW) { fs = Math.max(26, Math.floor(fs * maxW / w)); x.font = 'bold ' + fs + 'px ' + stack; }
      x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillStyle = '#fff'; x.fillText(lines[0], W / 2, H / 2);
    } else {
      // ---- 多行：字号同时受「最宽行」与「总高度」约束，垂直居中依次绘制 ----
      fs = 76;
      x.font = 'bold ' + fs + 'px ' + stack;
      let maxLineW = 0;
      for (const ln of lines) maxLineW = Math.max(maxLineW, x.measureText(ln).width);
      if (maxLineW > maxW) fs = Math.max(20, Math.floor(fs * maxW / maxLineW));
      let lh = fs * 1.16;
      if (lh * lines.length > H * 0.94) { fs = Math.max(18, Math.floor(fs * H * 0.94 / (lh * lines.length))); lh = fs * 1.16; }
      x.font = 'bold ' + fs + 'px ' + stack;
      x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillStyle = '#fff';
      const y0 = H / 2 - (lines.length - 1) * lh / 2;
      lines.forEach((ln, i) => x.fillText(ln, W / 2, y0 + i * lh));
    }
    const px = x.getImageData(0, 0, W, H).data, pts = [];
    const step = 2;
    for (let yy = 0; yy < H; yy += step) for (let xx = 0; xx < W; xx += step)
      if (px[(yy * W + xx) * 4 + 3] > 110) pts.push([xx, yy]);
    const a = new Float32Array(n * 3);
    if (!pts.length) { for (let i = 0; i < n; i++) a.set(sphere(rng(), rng(), R), i * 3); if (opts.captureSlots) clockSlots = new Int8Array(n).fill(-1); return a; }
    const sx = (R * 3.0) / W, sy = (R * 1.2) / H;
    const slots = opts.captureSlots ? new Int8Array(n) : null;
    const len = str.length;
    // 均匀分配：打乱候选像素后，每个像素分到 floor(n/P) 或 ceil(n/P) 个粒子，
    // 再在 2×2 采样单元内按黄金比低差异序列铺开。
    // （旧版用 pts[floor(rng()*P)] 有放回随机采样 → 有些像素被撞多次结块、有些没被撞成空洞，视觉上明显不均匀。）
    const P = pts.length;
    for (let i = P - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = pts[i]; pts[i] = pts[j]; pts[j] = t; }
    const q = Math.floor(n / P), rem = n % P;
    const GX = 0.7548776662466927, GY = 0.5698402909980532; // 低差异序列步长（黄金比共轭）
    const tx = x.measureText(str).width, x0 = (W - tx) / 2;
    let k = 0;
    for (let pi = 0; pi < P && k < n; pi++) {
      const p = pts[pi];
      const cnt = q + (pi < rem ? 1 : 0);
      let slot = 0;
      if (slots) {
        // 用实际绘制时的字符中心估算：canvas 上文本居中，字符均匀占据绘制宽度
        const rel = (p[0] - x0) / (tx || 1);
        slot = clamp(Math.floor(rel * len), 0, len - 1);
      }
      for (let c = 0; c < cnt && k < n; c++, k++) {
        const fx = (c * GX + rng() * 0.02) % 1;   // 单元内均匀铺开 + 微抖，避免完全重叠
        const fy = (c * GY + rng() * 0.02) % 1;
        a[k * 3]     = (p[0] + (fx - 0.5) * step - W / 2) * sx;
        a[k * 3 + 1] = -(p[1] + (fy - 0.5) * step - H / 2) * sy;
        // 【真 3D】文字/时钟粒子给可见厚度（±0.14），拖动旋转时能看到立体体积，不再是薄片。
        a[k * 3 + 2] = (rng() * 2 - 1) * 0.14;
        if (slots) slots[k] = slot;
      }
    }
    if (slots) clockSlots = slots;
    return a;
  }

  function clockString(seconds) {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0'), mm = String(d.getMinutes()).padStart(2, '0');
    return hh + ':' + mm + (seconds ? ':' + String(d.getSeconds()).padStart(2, '0') : '');
  }

  // ---- morph 引擎 ----
  const ST = {
    active: false, morphing: false, preset: '', t: 0, dur: 2.2,
    from: null, home: null, n: 0, pts: null, geo: null, mat: null, group: null,
    fitScale: 1, userScale: null,   // 【铺满适配】自动铺满 + AI 可控显示面积
    // 时钟翻页状态
    clockSlots: null, clockStr: '', clockSeconds: false, clockTimer: null,
    flip: null   // {t, dur, from, home, changedSlots:Set, slots, halfPhase}
  };
  const R = 1.15;
  let seedArr = null, fromBackup = null, arcDir = null;

  function ensureLayer() {
    if (ST.group) return;
    // 粒子数：低性能版大幅减少，与 machine.js 的预算思路一致
    const n = (typeof lowPower !== 'undefined' && lowPower) ? 9000 : (typeof small !== 'undefined' && small ? 18000 : 42000);
    ST.n = n;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), sz = new Float32Array(n), seed = new Float32Array(n);
    const rng = mulberry(20261130);
    seedArr = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // 初始/REST 位置：球壳状，贴近主粒子云
      const p = sphere(rng(), rng(), R * (0.7 + rng() * 0.5));
      pos[i * 3] = p[0]; pos[i * 3 + 1] = p[1]; pos[i * 3 + 2] = p[2];
      seed[i] = rng(); seedArr[i] = rng();
      sz[i] = 0.7 + rng() * 1.6;
      // 冷蓝→暖金渐变
      const warm = rng() > 0.62;
      col[i * 3] = warm ? 1.0 : 0.42; col[i * 3 + 1] = warm ? 0.72 : 0.84; col[i * 3 + 2] = warm ? 0.34 : 1.0;
    }
    fromBackup = new Float32Array(pos);
    // 【弧线汇聚】预计算每个粒子的飞行弯曲方向（单位向量，XY 平面为主 + 少量 Z）。
    // morph 中途粒子偏离直线沿弧线飞行，起止仍精确落在 from/home，视觉上形成"粒子流旋涡汇聚"。
    arcDir = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = seedArr[i] * Math.PI * 2;
      arcDir[i*3] = Math.cos(a); arcDir[i*3+1] = Math.sin(a); arcDir[i*3+2] = (seedArr[i] - 0.5) * 1.2;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aS', new THREE.BufferAttribute(sz, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 8);
    const m = new THREE.ShaderMaterial({
      uniforms: { uPixel: U.uPixel, uAlpha: { value: 0 }, uFade: { value: 0 },
        uTint: { value: new THREE.Color(1, 1, 1) }, uTintMix: { value: 0 },
        uRainbow: { value: 0 }, uBright: { value: 0.5 },
        // 【铺满适配】造型枢轴放大倍数同步补偿粒子点大小，避免放大后点云变稀疏。
        uFitScale: { value: 1 }, get uTime() { return U.uTime; } },
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: `uniform float uPixel; uniform float uFitScale; attribute vec3 aCol; attribute float aS,aSeed; varying vec3 vC; varying float vA; varying float vSeed; uniform float uAlpha;
        void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0); gl_Position=projectionMatrix*mv;
          gl_PointSize=aS*uPixel*(5.4/-mv.z)*(0.6+uAlpha*0.8)*uFitScale; vC=aCol; vSeed=aSeed; vA=(0.25+uAlpha*0.75); }`,
      fragmentShader: `uniform float uAlpha,uTintMix,uRainbow,uTime,uBright; uniform vec3 uTint; varying vec3 vC; varying float vA; varying float vSeed;
        vec3 hsv2rgb(vec3 c){ vec4 K=vec4(1.0,2.0/3.0,1.0/3.0,3.0); vec3 p=abs(fract(c.xxx+K.xyz)*6.0-K.www); return c.z*mix(K.xxx,clamp(p-K.xxx,0.0,1.0),c.y); }
        void main(){ vec2 d=gl_PointCoord-0.5; float r=dot(d,d)*4.0; if(r>1.0) discard;
          vec3 col=mix(vC,uTint,uTintMix);
          if(uRainbow>0.5) col=hsv2rgb(vec3(fract(vSeed+uTime*0.02),0.72,1.0));
          gl_FragColor=vec4(col*vA*uAlpha*uBright*exp(-r*2.2),1.0); }`
    });
    const pts = new THREE.Points(g, m); pts.renderOrder = 940; pts.frustumCulled = false;
    const group = new THREE.Group(); group.add(pts);
    // 【两套独立】造型层不挂 world，而挂自己的独立枢轴 pivot：
    //  - 不受常驻云 loop.js 的 world.rotation 基准(-1.08 倾角)影响，天然正对屏幕
    //  - 由 presets 自己维护 yaw/pitch，拖动可 3D 旋转，5 秒无操作自动回正到正面
    const pivot = new THREE.Group(); pivot.add(group); scene.add(pivot);
    Object.assign(ST, { pts, geo: g, mat: m, group, pivot,
      orbit: { yaw: 0, pitch: 0, lastDrag: 0, dragging: false } });
    // 主粒子云淡出/恢复用
    ST.hostFade = 1;
  }

  /**
   * 【两套互斥】AI 造型激活时把常驻粒子云 + 所有中心内容整体隐藏，恢复时显示回来。
   * 【修复】不再只依赖 core.js 初始化时的一次性快照（快照漏掉了 skins/nav/machine/music
   * 后续 scene.add 的对象），改为动态遍历 scene.children：除深空背景 sky 和造型自身
   * pivot 外全部隐藏。并记录造型激活标志，供 loop.js 跳过 skin core 的每帧渲染
   * （skin 的 frame 里 grp.visible=g>0.02 会把隐藏覆盖回来）。
   */
  function setHostVisible(on) {
    try {
      // 造型激活标志：loop.js 读它决定是否跳过 SK.core.frame
      window.__JARVIS_PRESET_ACTIVE__ = !on;
      // 1) 动态隐藏所有常驻 3D 对象（含 skin/holo/machine 等后续加载的），
      //    保留 sky 背景与造型自身 pivot。
      //    恢复时只还原"激活前本来可见"的对象，绝不把本就隐藏的 holo/machine
      //    等模块强行显示出来（否则会破坏它们的独立显隐）。
      if (typeof scene !== 'undefined' && scene && scene.children) {
        const keep = new Set();
        if (window.__JARVIS_SKY__) keep.add(window.__JARVIS_SKY__);
        if (ST.pivot) keep.add(ST.pivot);
        // 【音乐面板互斥修复】音乐面板的粒子 group 也是 scene.children 的一员，
        // 但它由 MUSIC 自己管理显隐；若在这里被当作"常驻云对象"记录并隐藏，
        // 面板会半透明/发白/图标错乱。必须排除，绝不碰它的 visible。
        if (window.__JARVIS_MUSIC_GROUP__) keep.add(window.__JARVIS_MUSIC_GROUP__);
        if (!on) {
          ST.hostVisibility = new Map();
          scene.children.forEach(o => {
            if (!o || keep.has(o)) return;
            if (o.renderOrder === -100) return;   // 背景始终保留
            ST.hostVisibility.set(o, o.visible);  // 记录激活前状态
            o.visible = false;
          });
        } else if (ST.hostVisibility) {
          ST.hostVisibility.forEach((wasVisible, o) => {
            if (o && !keep.has(o)) o.visible = wasVisible;
          });
          ST.hostVisibility = null;
        }
      }
      // 2) 兼容旧快照机制（world 与快照对象），双保险
      const arr = window.__JARVIS_HOST_OBJECTS__ || [];
      for (const o of arr) if (o && (!ST.pivot || o !== ST.pivot)) o.visible = on;
      if (window.__JARVIS_HOST_WORLD__) window.__JARVIS_HOST_WORLD__.visible = on;
      // 3) skin core 的 group：显式隐藏（它的 frame 会在 loop 里被跳过，见 loop.js）
      // 【修复】原写法 `typeof SK` 在同名 const 的 TDZ 内会抛 ReferenceError 被 catch 吞掉，
      // 导致这段隐藏逻辑从未生效。改为只读 skins.js 暴露的 window.__JARVIS_SK__。
      try {
        const SKG = window.__JARVIS_SK__ || null;
        if (SKG && SKG.core && SKG.core.group) SKG.core.group.visible = on;
      } catch (_) {}
      // 4) DOM 中心内容：轨道标签、字幕、讲述框
      const lb = document.getElementById('labels');
      if (lb) lb.style.opacity = on ? '' : '0';
      const sub = document.getElementById('subtitle');
      if (sub) sub.style.opacity = on ? '0' : '';
    } catch (_) {}
    ST.hostFade = on ? 1 : 0;
  }

  /** AI 颜色 → shader tint。返回 {hex?} 描述，便于 AI 回执。 */
  const COLOR_NAMES = {
    '红':'#ff3b5c','红色':'#ff3b5c','red':'#ff3b5c',
    '蓝':'#3b9dff','蓝色':'#3b9dff','blue':'#3b9dff','天蓝':'#38c6ff',
    '绿':'#3bff9e','绿色':'#3bff9e','green':'#3bff9e','青':'#26f0e0','青色':'#26f0e0','cyan':'#26f0e0',
    '金':'#ffcc55','金色':'#ffcc55','gold':'#ffcc55','golden':'#ffcc55',
    '橙':'#ff8a3b','橙色':'#ff8a3b','orange':'#ff8a3b',
    '紫':'#b06bff','紫色':'#b06bff','purple':'#b06bff','violet':'#b06bff',
    '粉':'#ff6fa8','粉色':'#ff6fa8','pink':'#ff6fa8',
    '白':'#ffffff','白色':'#ffffff','white':'#ffffff',
    '彩虹':'rainbow','彩色':'rainbow','rainbow':'rainbow','rgb':'rainbow',
    '冷蓝':'#6fb8ff','暖金':'#ffb060','默认':'','default':''
  };
  function applyColor(color) {
    if (!ST.mat) return { ok: false };
    const u = ST.mat.uniforms;
    const key = String(color == null ? '' : color).trim().toLowerCase();
    if (!key || COLOR_NAMES[key] === '') {
      u.uTintMix.value = 0; u.uRainbow.value = 0;
      return { ok: true, color: key || 'default' };
    }
    if (COLOR_NAMES[key] === 'rainbow') {
      u.uTintMix.value = 0; u.uRainbow.value = 1;
      return { ok: true, color: 'rainbow' };
    }
    let hex = COLOR_NAMES[key] || key;
    if (/^#?[0-9a-f]{6}$/i.test(hex)) {
      const h = hex.replace('#', '');
      u.uTint.value.set(parseInt(h.slice(0,2),16)/255, parseInt(h.slice(2,4),16)/255, parseInt(h.slice(4,6),16)/255);
      u.uTintMix.value = 1; u.uRainbow.value = 0;
      return { ok: true, color: '#' + h };
    }
    u.uTintMix.value = 0; u.uRainbow.value = 0;
    return { ok: false, error: '未知颜色: ' + color };
  }

  /** AI 造型拖动增量（loop.js 在 rotV 有值时转发）。dx=横向, dy=纵向。 */
  function dragRot(dx, dy) {
    if (!ST.active || !ST.orbit) return;
    ST.orbit.yaw = clamp(ST.orbit.yaw + dx * 2.0, -Math.PI, Math.PI);
    ST.orbit.pitch = clamp(ST.orbit.pitch + dy * 2.0, -1.35, 1.35);
    ST.orbit.lastDrag = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  }

  function setHostFade(v) {
    ST.hostFade = v;
    // 淡出主粒子云：用现成的全局增益 uGain（core.js 有）
    try { if (U && U.uGain) U.uGain.value = 0.18 + 0.82 * v; } catch (_) {}
  }

  // 就近原则：把 n 个 target 分配给 n 个粒子。
  // 【性能修复·关键】旧实现用字符串 `${x},${y},${z}` 做网格键，42000 粒子 × 125 格 = 525 万次
  // 字符串拼接 + Map 查找，实测阻塞主线程 2.9 秒；且簇状造型（心形/文字）末尾找不到邻近格子时
  // 退化到全文线性扫描（最坏 n²），真机上直接卡死几十秒 → 表现就是"造型有时成功、大部分失败"。
  // 现改为 Morton 空间填充曲线键 + 索引排序配对：纯数值、O(n log n)、无退化分支、结果确定。
  function morton10(v) {
    let n = Math.floor((v * 0.5 + 0.5) * 1023);
    if (!(n >= 0)) n = 0; else if (n > 1023) n = 1023;
    n = (n | (n << 16)) & 0x030000FF;
    n = (n | (n << 8)) & 0x0300F00F;
    n = (n | (n << 4)) & 0x030C30C3;
    n = (n | (n << 2)) & 0x09249249;
    return n;
  }
  function assignNearest(from, target, n) {
    const home = new Float32Array(n * 3);
    const fk = new Float64Array(n), tk = new Float64Array(n);
    // 归一化到 [-1,1]：造型纵向可达 ±1.9，直接用会撞到 1023 上限导致键饱和
    const inv = 1 / (R * 2.6);
    for (let i = 0; i < n; i++) {
      const j = i * 3;
      fk[i] = morton10(from[j] * inv) | (morton10(from[j + 1] * inv) << 1) | (morton10(from[j + 2] * inv) << 2);
      tk[i] = morton10(target[j] * inv) | (morton10(target[j + 1] * inv) << 1) | (morton10(target[j + 2] * inv) << 2);
    }
    const fi = new Uint32Array(n), ti = new Uint32Array(n);
    for (let i = 0; i < n; i++) { fi[i] = i; ti[i] = i; }
    // 键相同的粒子顺序无关紧要（仍然一一对应），排序保证双向都是同一个空间顺序
    fi.sort((a, b) => fk[a] - fk[b]);
    ti.sort((a, b) => tk[a] - tk[b]);
    for (let k = 0; k < n; k++) {
      const i = fi[k], j = ti[k];
      home[i * 3] = target[j * 3];
      home[i * 3 + 1] = target[j * 3 + 1];
      home[i * 3 + 2] = target[j * 3 + 2];
    }
    return home;
  }

  /**
   * 【铺满适配】根据造型点云的实际包围盒 + 相机视锥，计算让造型尽量铺满可用面积的枢轴缩放。
   * - 造型 home 坐标一般在 ±R 量级（文字约 ±1.7、心形 ±1.3、螺旋纵向 ±2.2）。
   * - 相机 z=7.2 / fov=38° 时，屏幕半高≈2.48 世界单位；横屏半宽更大。
   *   旧版固定 R=1.15 不缩放 → 造型只占中间一小块（用户主要痛点）。
   * - 取宽/高两个方向缩放的较小者，保证既不裁切又尽量铺满；再乘 AI 的 scale 系数。
   * - 只缩放 ST.pivot（造型独立枢轴），不碰 morph 的 from/home 数值，逻辑零副作用。
   */
  function computeFitScale(target, n, opts) {
    let mx = 0.001, my = 0.001;
    for (let i = 0; i < n; i++) {
      const j = i * 3;
      const ax = Math.abs(target[j]), ay = Math.abs(target[j + 1]);
      if (ax > mx) mx = ax;
      if (ay > my) my = ay;
    }
    const fovRad = camera.fov * PI / 360;
    const halfH = Math.tan(fovRad) * camera.position.z;   // z=0 平面可视半高
    const halfW = halfH * camera.aspect;                   // 可视半宽
    // 铺满比例：占可视区 88%（留 12% 边距避免粒子贴边/被系统栏裁切）
    const fill = 0.88;
    const scaleX = (halfW * fill) / mx;
    const scaleY = (halfH * fill) / my;
    let s = Math.min(scaleX, scaleY);
    if (!(s > 0) || !isFinite(s)) s = 1;
    // AI 显式 scale（0.3~2.5）作为额外倍数；不传则全自动铺满
    const req = opts && Number(opts.scale);
    if (req && req > 0) s = s * clamp(req, 0.3, 2.5);
    return clamp(s, 0.4, 7);
  }

  /** 应用缩放：枢轴 scale + 点大小补偿 + 回执描述 */
  function applyFit(scale) {
    ST.fitScale = scale;
    try { if (ST.pivot) ST.pivot.scale.setScalar(scale); } catch (_) {}
    // 点大小补偿：点云放大 K 倍，点也放大（限幅避免过曝/糊）
    try { if (ST.mat && ST.mat.uniforms.uFitScale) ST.mat.uniforms.uFitScale.value = clamp(Math.sqrt(scale), 0.7, 2.2); } catch (_) {}
  }

  /** AI 运行中调整显示面积：level/scale 倍数（相对自动铺满基准）。 */
  function setScale(v) {
    if (!ST.active || !ST.home) return { ok: false, error: '当前没有造型可缩放' };
    const req = clamp(Number(v) || 1, 0.3, 2.5);
    // 由 home 包围盒重算基准再乘用户的 level，避免依赖上一次的 fitScale
    let mx = 0.001, my = 0.001;
    for (let i = 0; i < ST.n; i++) {
      const j = i * 3, ax = Math.abs(ST.home[j]), ay = Math.abs(ST.home[j + 1]);
      if (ax > mx) mx = ax;
      if (ay > my) my = ay;
    }
    const halfH = Math.tan(camera.fov * PI / 360) * camera.position.z;
    const halfW = halfH * camera.aspect;
    const base = Math.min((halfW * 0.88) / mx, (halfH * 0.88) / my);
    applyFit(clamp(base * req, 0.4, 7));
    ST.userScale = req;
    return { ok: true, scale: req, fitScale: Number(ST.fitScale.toFixed(2)) };
  }

  /** 摆出造型。name=预设名，opts={duration, text, scale} */
  function show(name, opts) {
    opts = opts || {};
    const def = PRESETS[name];
    if (!def) return { ok: false, error: '未知预设: ' + name, presets: list() };
    // 【字体就绪守卫】文字/时钟预设依赖内置中文字形；字体未加载完时 fillText 会画空白，
    // 首帧采样拿不到像素→塌成球。等字体就绪后重试一次（_fontRetried 防循环）。
    if ((name === 'text' || name === 'clock') && !opts._fontRetried && !fontReady()) {
      const p = (document.fonts && document.fonts.load)
        ? document.fonts.load('700 118px ' + CN_FONT, '欢迎回家JARVIS0123')
        : Promise.resolve();
      try { if (window.JVLOG) window.JVLOG.add('PARTICLE', 'show(' + name + ') 字体未就绪→异步等待重试（_fontRetried=' + !!opts._fontRetried + '）'); } catch (_) {}
      Promise.resolve(p).catch(() => {}).then(() => {
        try { if (window.JVLOG) window.JVLOG.add('PARTICLE', 'show(' + name + ') 字体就绪回调触发，开始重试'); } catch (_) {}
        const o2 = Object.assign({}, opts, { _fontRetried: true });
        try { show(name, o2); } catch (e) { try { if (window.JVLOG) window.JVLOG.add('ERR', '字体重试 show 异常: ' + (e && e.message)); } catch (_) {} }
      });
      return { ok: true, pending_font: true, preset: name, zh: def.zh,
        note: '内置字体加载中，字形就绪后自动排布' };
    }
    ensureLayer();
    const rng = mulberry(1337 + name.length * 7);
    const target = def.build(ST.n, R, rng, opts);
    // 【铺满适配】造型自动铺满可用显示区；AI 可传 scale 覆盖大小
    ST.userScale = (opts && Number(opts.scale) > 0) ? clamp(Number(opts.scale), 0.3, 2.5) : null;
    applyFit(computeFitScale(target, ST.n, opts));
    try { if (window.JVLOG) window.JVLOG.add('PARTICLE', '铺满适配 fitScale=' + ST.fitScale.toFixed(2) + ' (AI scale=' + (ST.userScale || 'auto') + ')'); } catch (_) {}
    const posAttr = ST.geo.attributes.position, cur = posAttr.array;
    // 从当前位置出发（若正在 morph，从当前插值位置平滑接续）
    const from = new Float32Array(cur);
    ST.home = assignNearest(from, target, ST.n);
    ST.from = from;
    ST.fromShape = 'current';
    ST.preset = name;
    ST.dur = clamp(Number(opts.duration) || 2.2, 0.3, 12);
    // 【修复】从 clock 翻页态切到新预设时，必须清掉遗留 flip，否则 frame 走翻页分支抢占 morph → 卡住
    ST.flip = null;
    ST.t = 0; ST.morphing = true; ST.active = true; ST.toHome = true;
    try { if (window.JVLOG) window.JVLOG.add('PARTICLE', '造型开始: ' + name + ' 粒子数=' + ST.n + ' 时长=' + ST.dur.toFixed(1) + 's → 隐藏常驻云/全屏'); } catch (_) {}
    // 【两套互斥】常驻粒子云完全不渲染；【颜色】AI 指定染色
    setHostVisible(false);
    // 【全屏粒子云】造型激活时左右侧栏向两侧滑出，整屏让给粒子云
    try { document.body.classList.add('fullcloud'); } catch (_) {}
    const colorInfo = applyColor(opts.color);
    // 造型枢轴回正到正面标准位（每次 show 都从最佳视角开始）
    if (ST.orbit) { ST.orbit.yaw = 0; ST.orbit.pitch = 0; ST.orbit.lastDrag = (typeof performance !== 'undefined' ? performance.now() : Date.now()); }
    ST.group.visible = true;
    // 时钟预设：启动自动刷新定时器（翻页刷新，而非整体重排）
    stopClockTimer();
    if (name === 'clock') {
      // 严格解析：字符串 "false" / 0 都不能当成 true（旧版 !! 会把 "false" 误判成每秒翻页→整屏闪）
      ST.clockSeconds = opts.seconds === true || opts.seconds === 1 ||
        opts.seconds === '1' || opts.seconds === 'true';
      const tick = () => { if (ST.active && ST.preset === 'clock') flipClock(); };
      if (ST.clockSeconds) ST.clockTimer = setInterval(tick, 1000);
      else {
        const ms = 60000 - (Date.now() % 60000) + 60;
        ST.clockTimer = setTimeout(function loop() { tick(); ST.clockTimer = setTimeout(loop, 60000); }, ms);
      }
    }
    return { ok: true, preset: name, zh: def.zh, count: ST.n, duration: ST.dur,
      text: opts.text || (opts.phrase && PHRASES[opts.phrase]) || undefined,
      color: colorInfo.color || 'default', color_ok: colorInfo.ok !== false,
      mode: '独立粒子云（常驻云已隐藏，可拖动旋转，5秒自动回正）' };
  }

  function stopClockTimer() {
    if (ST.clockTimer) { clearTimeout(ST.clockTimer); clearInterval(ST.clockTimer); ST.clockTimer = null; }
  }

  /**
   * 时钟翻页：逐字符位检测变化，只让变化的数字位做翻页动画。
   * split-flap 神韵：变化的位，上半区粒子绕水平中线向上翻出（y 收缩 + z 前凸 + 淡出），
   * 下半区粒子翻入。未变化的位保持原位。全程 CPU 写 position。
   */
  function flipClock() {
    if (!ST.group || !ST.active || ST.preset !== 'clock') return { ok: false, idle: true };
    const nextStr = clockString(ST.clockSeconds);
    const prevStr = ST.clockStr;   // build 会改写 clockStr，必须先存旧值
    if (nextStr === prevStr) return { ok: true, unchanged: true };
    const rng = mulberry(4242);
    const target = PRESETS.clock.build(ST.n, R, rng, { seconds: ST.clockSeconds });
    const newSlots = clockSlots, newStr = prevStr;
    const posAttr = ST.geo.attributes.position, cur = posAttr.array;
    const from = new Float32Array(cur);
    const home = assignNearest(from, target, ST.n);
    // 哪些字符位变了（冒号位永远不变）
    const changed = new Set();
    const L = Math.max(newStr.length, nextStr.length);
    for (let c = 0; c < L; c++) if (newStr[c] !== nextStr[c]) changed.add(c);
    ST.flip = {
      t: 0, dur: ST.clockSeconds ? 0.5 : 0.9,
      from, home, slots: newSlots, changed,
      prevStr: newStr, nextStr
    };
    ST.morphing = false;   // 交给翻页分支处理
    return { ok: true, from: newStr, to: nextStr, changedSlots: [...changed] };
  }

  /** 恢复：反向 morph 回球状（主粒子云原位），完成后淡出本层、淡入主云 */
  function reset(opts) {
    try { if (window.JVLOG) window.JVLOG.add('AUTO', 'reset 被调用 active=' + ST.active + ' preset=' + (ST.preset || '-') + (opts && opts.duration ? ' dur=' + opts.duration : '')); } catch (_) {}
    if (!ST.active) return { ok: true, idle: true };
    stopClockTimer();
    ST.flip = null;
    opts = opts || {};
    const posAttr = ST.geo.attributes.position, cur = posAttr.array;
    ST.from = new Float32Array(cur);
    ST.home = new Float32Array(fromBackup); // 球状 REST 分布
    ST.t = 0; ST.morphing = true; ST.toHome = false;
    ST.dur = clamp(Number(opts.duration) || 1.8, 0.3, 12);
    return { ok: true, reset: true, duration: ST.dur };
  }

  function list() {
    return Object.keys(PRESETS).map(k => ({ name: k, zh: PRESETS[k].zh, en: PRESETS[k].en }));
  }
  function phrases() {
    return Object.keys(PHRASES).map(k => ({ key: k, text: PHRASES[k] }));
  }

  // 每个粒子自己的错峰权重：0..1，决定它何时起步、走多快（"每秒一段距离"）
  function progress(i, t, dur) {
    const s = seedArr ? seedArr[i] : 0;
    const delay = s * 0.32;                       // 最多延迟 32% 时长起步（略微收紧，排布更聚拢）
    const local = clamp((t / dur - delay) / (1 - delay), 0, 1);
    // 更"丝滑"的 quintic ease-in-out：起步更含蓄、中段更快、落位更稳，过渡更高级
    return local * local * local * (local * (local * 6 - 15) + 10);
  }

  /** 每帧推进。由 loop.js 调用 */
  function frame(dt) {
    if (!ST.group || !ST.group.visible) return;
    const nowMs = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    // 【3D 拖动 + 5 秒自动回正】枢轴旋转跟手；停手 5 秒后平滑回到标准正面（yaw/pitch→0）。
    if (ST.orbit && ST.pivot) {
      if (!ST.orbit.dragging && nowMs - ST.orbit.lastDrag > 5000) {
        const k = Math.min(1, dt * 1.8);
        ST.orbit.yaw += (0 - ST.orbit.yaw) * k;
        ST.orbit.pitch += (0 - ST.orbit.pitch) * k;
        if (Math.abs(ST.orbit.yaw) < 0.002) ST.orbit.yaw = 0;
        if (Math.abs(ST.orbit.pitch) < 0.002) ST.orbit.pitch = 0;
      }
      ST.pivot.rotation.y = ST.orbit.yaw;
      ST.pivot.rotation.x = ST.orbit.pitch;
    }
    const posAttr = ST.geo.attributes.position, arr = posAttr.array;
    const alpha = ST.mat.uniforms.uAlpha;
    if (ST.flip) {
      // ---- 时钟翻页动画 ----
      const F = ST.flip;
      F.t += dt;
      const p = clamp(F.t / F.dur, 0, 1);
      const slots = F.slots;
      for (let i = 0; i < ST.n; i++) {
        const j = i * 3;
        const slot = slots ? slots[i] : 0;
        const isChanging = F.changed.has(slot);
        if (!isChanging) {
          // 未变化的位：直接落在新 home
          arr[j] = F.home[j]; arr[j + 1] = F.home[j + 1]; arr[j + 2] = F.home[j + 2];
          continue;
        }
        // 变化的位：以字符位水平中线为轴翻页。
        // yc = 相对中线的偏移；上半(yc>0)先翻出，下半(yc<0)后翻入。
        const hx = F.home[j], hy = F.home[j + 1], hz = F.home[j + 2];
        const upper = hy >= 0;   // 目标 y 的符号决定上下半区
        // 上半区在 0~0.5 翻出，下半区在 0.5~1 翻入（错峰）
        let lp;
        if (upper) lp = clamp(p / 0.55, 0, 1);
        else lp = clamp((p - 0.35) / 0.65, 0, 1);
        // 绕水平轴旋转角：0→90°→0，中点最大（压扁 + 前凸）
        const ang = Math.sin(lp * PI) * (PI / 2);
        const mix = Math.min(1, p * 1.4);
        const baseX = F.from[j] + (hx - F.from[j]) * mix;
        const ry = F.from[j + 1] + (hy - F.from[j + 1]) * mix;   // 基础 y 插值
        const cy = 0;   // 数字整体以 y=0 为中线
        arr[j] = baseX;
        arr[j + 1] = cy + (ry - cy) * Math.cos(ang);
        arr[j + 2] = hz + Math.abs(ry - cy) * Math.sin(ang) * 0.5 + (upper ? 0.12 : -0.06) * Math.sin(ang);
      }
      posAttr.needsUpdate = true;
      // 修复"每秒闪一下"：不要把整层 alpha 压暗做翻页阴影——预设层就是画面主体，
      // 整层变暗会被看成整屏闪烁。翻页动感已由粒子绕轴翻转+前后错峰表达，亮度保持恒定。
      alpha.value = 1;
      if (p >= 1) {
        // 翻页完成：home 视为新的 from，清翻页状态，回到保持分支
        const pos = ST.geo.attributes.position.array;
        ST.from = new Float32Array(pos);
        ST.home = F.home;
        ST.flip = null;
        alpha.value = 1;
      }
    } else if (ST.morphing) {
      ST.t += dt;
      const p = clamp(ST.t / ST.dur, 0, 1);
      for (let i = 0; i < ST.n; i++) {
        const k = progress(i, ST.t, ST.dur);
        const j = i * 3;
        // 【弧线汇聚】sin(k·π) 起止为 0、中点最大，粒子沿各自方向轻微弯曲飞行，
        // 落位时偏移归零（精确落在 home），形成旋涡流动而非生硬直线穿插。
        const bow = arcDir ? Math.sin(k * Math.PI) * 0.14 : 0;
        arr[j] = ST.from[j] + (ST.home[j] - ST.from[j]) * k + (arcDir ? arcDir[j] * bow : 0);
        arr[j + 1] = ST.from[j + 1] + (ST.home[j + 1] - ST.from[j + 1]) * k + (arcDir ? arcDir[j + 1] * bow : 0);
        arr[j + 2] = ST.from[j + 2] + (ST.home[j + 2] - ST.from[j + 2]) * k + (arcDir ? arcDir[j + 2] * bow : 0);
      }
      posAttr.needsUpdate = true;
      const targetAlpha = ST.toHome ? 1 : 0;
      alpha.value += (targetAlpha - alpha.value) * Math.min(1, dt * 3);
      if (p >= 1) {
        ST.morphing = false;
        try { if (window.JVLOG) window.JVLOG.add('PARTICLE', (ST.toHome ? '造型完成' : '恢复完成') + ': ' + (ST.preset || '-') + ' active→' + (ST.toHome ? 'true' : 'false')); } catch (_) {}
        if (!ST.toHome) { // 恢复完成：隐藏造型层，重新渲染常驻粒子云
          ST.active = false; ST.group.visible = false;
          // 【修复】music.js 面板 show 时会先 PRESETS.reset() 再 setHostVisible(false)；
          // 若这里无条件恢复常驻云，约 1.8s 后 morph 完成会把音乐面板的互斥破坏。
          // 音乐面板仍可见时保持常驻云隐藏。
          const musicOn = (typeof MUSIC !== 'undefined' && MUSIC && MUSIC.isVisible && MUSIC.isVisible());
          if (!musicOn) setHostVisible(true);   // 两套互斥：常驻云恢复渲染
          // 【全屏粒子云】造型撤销，左右侧栏滑回（音乐面板可见时保持全屏）
          try {
            if (!musicOn) document.body.classList.remove('fullcloud');
          } catch (_) {}
          try { if (U && U.uGain) U.uGain.value = 1; } catch (_) {}
          alpha.value = 0;
        }
      }
    } else if (ST.active) {
      // 保持造型时的轻微呼吸（沿法线的很小扰动，避免死板）
      const t = (typeof simT !== 'undefined' ? simT : 0);
      for (let i = 0; i < ST.n; i++) {
        const j = i * 3, ph = seedArr ? seedArr[i] * 40 : i;
        arr[j + 1] = ST.home[j + 1] + Math.sin(t * 0.8 + ph) * 0.012;
      }
      posAttr.needsUpdate = true;
      alpha.value += (1 - alpha.value) * Math.min(1, dt * 3);
    }
  }

  // ---- 消息入口：接收 JarvisBridge.emit 的 type:'particle' ----
  function onMessage(m) {
    const a = (m.action || 'show');
    try { if (window.JVLOG) window.JVLOG.add('PARTICLE', 'onMessage 进入 action=' + a + ' name=' + (m.name || m.preset || m.shape || '-') + ' 当前preset=' + (ST.preset || '-') + ' active=' + ST.active + ' morphing=' + ST.morphing); } catch (_) {}
    if (a === 'list') return { ok: true, presets: list(), phrases: phrases() };
    if (a === 'reset' || a === 'restore' || a === 'home') return reset(m);
    if (a === 'hide') return reset(m);
    if (a === 'color') {
      // 造型层着色（常驻云颜色由 skin-picker.js 的 __JARVIS_SET_CLOUD_COLOR__ 负责）
      const r = applyColor(m.color != null ? m.color : m.value);
      if (typeof window.__JARVIS_SET_CLOUD_COLOR__ === 'function') window.__JARVIS_SET_CLOUD_COLOR__(m.color != null ? m.color : m.value);
      return r;
    }
    if (a === 'scale' || a === 'size' || a === 'zoom') return setScale(m.scale != null ? m.scale : m.value);
    if (a === 'flip') { if (ST.preset !== 'clock') show('clock', m); return flipClock(); }
    if (a === 'show' || a === 'preset' || a === 'shape') return show(m.name || m.preset || m.shape || 'sphere', m);
    return { ok: false, error: '未知 action: ' + a };
  }

  // 屏幕/相机尺寸变化时重算铺满（横竖屏切换、分屏），保持全屏占比
  addEventListener('resize', function () {
    if (!ST.active || !ST.home) return;
    const req = ST.userScale || 1;
    let mx = 0.001, my = 0.001;
    for (let i = 0; i < ST.n; i++) {
      const j = i * 3, ax = Math.abs(ST.home[j]), ay = Math.abs(ST.home[j + 1]);
      if (ax > mx) mx = ax;
      if (ay > my) my = ay;
    }
    const halfH = Math.tan(camera.fov * PI / 360) * camera.position.z;
    const halfW = halfH * camera.aspect;
    const base = Math.min((halfW * 0.88) / mx, (halfH * 0.88) / my);
    applyFit(clamp(base * req, 0.4, 7));
  });

  // ---- 恢复按钮：HUD 上的常驻小按钮，造型激活时显示 ----
  function ensureButton() {
    if (document.getElementById('presetResetBtn')) return;
    const b = document.createElement('button');
    b.id = 'presetResetBtn';
    b.textContent = '↺ 恢复';
    b.setAttribute('aria-label', '恢复粒子云原始排列');
    // 【弱化】恢复按钮不再居中发光抢眼：缩小、半透明、细边、无阴影、移到右下角贴边。
    b.style.cssText = 'position:fixed;right:calc(14px + env(safe-area-inset-right,0px));bottom:calc(14px + env(safe-area-inset-bottom,0px));z-index:1200;' +
      'padding:7px 12px;border:1px solid rgba(var(--sk-pri,127,219,255),.22);border-radius:16px;' +
      'background:rgba(6,20,30,.42);color:rgba(191,233,255,.62);font:500 11px/1 ui-monospace,monospace;letter-spacing:.08em;' +
      'cursor:pointer;box-shadow:none;display:none;opacity:.55;transition:opacity .25s,background .25s,border-color .25s';
    b.addEventListener('mouseenter', function () { b.style.opacity = '1'; b.style.background = 'rgba(6,20,30,.8)'; b.style.borderColor = 'rgba(var(--sk-pri,127,219,255),.5)'; });
    b.addEventListener('mouseleave', function () { b.style.opacity = '.55'; b.style.background = 'rgba(6,20,30,.42)'; b.style.borderColor = 'rgba(var(--sk-pri,127,219,255),.22)'; });
    b.addEventListener('click', () => {
      const r = reset();
      try { window.JarvisBridge && JarvisBridge.post(JSON.stringify({ type: 'particle_result', result: r })); } catch (_) {}
    });
    document.body.appendChild(b);
  }

  let _lastReport = '';
  function updateButton() {
    const b = document.getElementById('presetResetBtn');
    if (b) {
      const show = ST.active || ST.morphing;
      b.style.display = show ? 'block' : 'none';
    }
    // 状态变化上报给原生 → 粒子端口缓存（AI 查询 /health 用）
    const sig = (ST.active ? '1' : '0') + '|' + ST.preset;
    if (sig !== _lastReport) {
      _lastReport = sig;
      try { window.JarvisBridge && JarvisBridge.post(JSON.stringify({ type: 'particle_result', active: ST.active, preset: ST.preset })); } catch (_) {}
    }
  }

  // 暴露全局 API
  window.PRESETS = {
    show, reset, list, phrases, frame, onMessage, dragRot, setHostVisible, setScale,
    applyColor,
    isActive: () => ST.active,
    current: () => ST.preset,
    fitScale: () => Number((ST.fitScale || 1).toFixed(2)),
    initUI: ensureButton
  };
  window.__JARVIS_PRESETS__ = window.PRESETS;

  // 初始化 UI 按钮（DOM 就绪后）
  function boot() { ensureButton(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  // 定时同步按钮显示状态
  setInterval(updateButton, 250);
})();
/* presets>> */
