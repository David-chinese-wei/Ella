'use strict';
/* <<music · 音乐粒子面板
 * 由 AI 显式调用（music_panel show）才显示，可点关闭，不自动弹。
 * 面板所有可见元素（封面/歌词/进度条/按钮，含关闭键）全部由粒子构成；
 * DOM 只保留全透明点击热区，不渲染任何可见样式。
 * 左侧圆角方形封面；右侧自上而下：歌名→歌词→进度条→上一首/播放暂停/下一首，
 * 且文字严格约束在封面高度内。
 * 切换歌词/曲目/进度时，粒子从当前位置缓动飞向新采样位置（最近邻对应 + 0.9s 过渡），不再瞬间跳变。
 * 自动侦测音乐 App 图标（appIcon）/封面主色调，给按钮粒子自动染色。
 * 与粒子造型共用「两套互斥」：面板显示时常驻粒子云不渲染。
 */
(function () {
  if (window.__JARVIS_MUSIC__) return;

  const PI = Math.PI, TAU = PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  function mulberry(seed) { let t = seed >>> 0; return function () { t += 0x6D2B79F5; let r = Math.imul(t ^ t >>> 11, 1 | t); r ^= r + Math.imul(r ^ r >>> 7, 61 | r); return ((r ^ r >>> 14) >>> 0) / 4294967296; }; }

  const ST = {
    active: false, visible: false, t: 0, dur: 1.6,
    pts: null, geo: null, mat: null, group: null, n: 0,
    track: null, phase: 'idle', alpha: 0,
    buttons: [],
    progress: 0, duration: 0, playing: false,
    accent: [1.0, 0.82, 0.48],          // 按钮粒子主色，检测到图标/封面主色调后覆盖
    // 粒子 morph：从 from 缓动到 home，颜色 fromCol→toCol
    home: null, from: null, fromCol: null, toCol: null,
    morphT: 0, morphDur: 0.9, morphing: false,
    // 鼓点跳动
    beat: 0, beatOn: false, beatBpm: 0, beatMode: 'off', beatCount: 0
  };
  const R = 1.15;
  let seedArr = null;
  const ACCENT_DEFAULT = [1.0, 0.82, 0.48];
  let _accentSrc = '';

  // 内置中文字体预热（与 presets.js 共用同一 JarvisCN 字形）
  try { if (document.fonts && document.fonts.load) document.fonts.load('400 44px JarvisCN', '歌词上一首下一首未知曲目'); } catch (_) {}
  function cnFontReady() {
    try { return !document.fonts || !document.fonts.check || document.fonts.check('400 44px JarvisCN', '歌'); }
    catch (_) { return true; }
  }

  const SKIN = {
    title: '#bfe9ff', artist: '#8fb8cc', lyric: '#d8f0ff',
    btn: '#ffcf7a', btnHot: '#7fe0ff', frame: 'rgba(127,219,255,0.55)'
  };

  function ensureLayer() {
    if (ST.geo) return;
    const n = (typeof lowPower !== 'undefined' && lowPower) ? 12000 : (typeof small !== 'undefined' && small ? 20000 : 36000);
    ST.n = n;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), sz = new Float32Array(n);
    seedArr = new Float32Array(n);
    const rng = mulberry(90210);
    for (let i = 0; i < n; i++) { pos[0] = 0; seedArr[i] = rng(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aS', new THREE.BufferAttribute(sz, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 8);
    const m = new THREE.ShaderMaterial({
      uniforms: { uPixel: U.uPixel, uAlpha: { value: 0 }, uBeat: { value: 0 }, get uTime(){ return U.uTime; } },
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: `uniform float uPixel,uBeat,uTime; attribute vec3 aCol; attribute float aS; varying vec3 vC; varying float vB;
        void main(){
          vec3 p = position;
          float ph = sin(p.x*7.0 + p.y*5.0 + uTime*1.3)*0.5+0.5;
          p *= 1.0 + uBeat*(0.10 + 0.10*ph);
          p.y += uBeat*0.06*sin(p.x*9.0 + uTime*2.0);
          vec4 mv=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*mv;
          gl_PointSize=aS*uPixel*(6.2/-mv.z)*(1.0+uBeat*0.55); vC=aCol; vB=uBeat;
        }`,
      // 【过曝修复】降低加色增益：原 c*uAlpha*exp(-r*2) 在 36000 粒子密集堆叠下
      // 会加色饱和到纯白（发白糊成一片）。乘 0.55 并收紧高斯核 exp(-r*3.2)，
      // 让笔画边缘清晰、不糊成白团。
      fragmentShader: `uniform float uAlpha; varying vec3 vC; varying float vB; void main(){ vec2 d=gl_PointCoord-0.5; float r=dot(d,d)*4.0; if(r>1.0) discard;
        vec3 c = vC*(1.0+vB*0.35); gl_FragColor=vec4(c*uAlpha*exp(-r*3.2)*0.55,1.0); }`
    });
    const pts = new THREE.Points(g, m); pts.renderOrder = 950; pts.frustumCulled = false;
    const group = new THREE.Group(); group.add(pts); scene.add(group);
    group.visible = false;
    Object.assign(ST, { pts, geo: g, mat: m, group });
    // 【互斥修复】暴露给 presets.js：其 setHostVisible 遍历 scene.children 时必须把
    // 本 group 排除在"常驻云对象"之外，否则音乐面板粒子会被误隐藏→发白/图标错乱。
    window.__JARVIS_MUSIC_GROUP__ = group;
  }

  function markNeedsUpdate() {
    if (!ST.geo) return;
    ST.geo.attributes.position.needsUpdate = true;
    ST.geo.attributes.aCol.needsUpdate = true;
    ST.geo.attributes.aS.needsUpdate = true;
  }

  /** 圆角矩形路径（不依赖 roundRect API，兼容性更好） */
  function roundRectPath(x, px, py, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    x.beginPath();
    x.moveTo(px + r, py);
    x.lineTo(px + w - r, py); x.quadraticCurveTo(px + w, py, px + w, py + r);
    x.lineTo(px + w, py + h - r); x.quadraticCurveTo(px + w, py + h, px + w - r, py + h);
    x.lineTo(px + r, py + h); x.quadraticCurveTo(px, py + h, px, py + h - r);
    x.lineTo(px, py + r); x.quadraticCurveTo(px, py, px + r, py);
    x.closePath();
  }

  /** 从图像 data URL 提取主色调（自动侦测音乐图标/封面 → 给按钮粒子染色） */
  function dominantColor(dataUrl, cb) {
    try {
      const img = new Image();
      img.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = c.height = 24;
          const g = c.getContext('2d');
          const s = Math.min(img.width, img.height) || 1;
          g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 24, 24);
          const d = g.getImageData(0, 0, 24, 24).data;
          let r = 0, gg = 0, b = 0, cnt = 0;
          for (let i = 0; i < d.length; i += 4) {
            if (d[i + 3] < 40) continue;
            const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
            if (lum < 32) continue;                 // 忽略近黑像素
            r += d[i]; gg += d[i + 1]; b += d[i + 2]; cnt++;
          }
          if (!cnt) { cb(null); return; }
          r /= cnt * 255; gg /= cnt * 255; b /= cnt * 255;
          const lift = 0.32;                        // 向白混合，保证暗背景上可见
          r = r * (1 - lift) + lift; gg = gg * (1 - lift) + lift; b = b * (1 - lift) + lift;
          const mx = Math.max(r, gg, b, 0.001);
          r /= mx; gg /= mx; b /= mx;              // 归一化保留色相
          const k = Math.min(1, 0.98 / Math.max(r, gg, b));
          cb([r * k, gg * k, b * k]);
        } catch (_) { cb(null); }
      };
      img.onerror = () => cb(null);
      img.src = dataUrl;
    } catch (_) { cb(null); }
  }

  function accentCss() {
    return 'rgb(' + ST.accent.map(v => Math.round(clamp(v, 0, 1) * 255)).join(',') + ')';
  }

  function refreshAccent(track) {
    const src = (track && (track.appIcon || track.cover)) || '';
    if (!src || src === _accentSrc) return;
    _accentSrc = src;
    dominantColor(src, col => {
      if (!col) return;
      ST.accent = col;
      if (ST.visible) rebuild(true);                // 染色后粒子平滑过渡
    });
  }

  /** 离屏 canvas 绘制整个面板：返回 {cvs, buttons}；所有可见元素都会成为粒子。 */
  function buildPanel(track) {
    const W = 900, H = 560;
    const cvs = document.createElement('canvas'); cvs.width = W; cvs.height = H;
    const x = cvs.getContext('2d');
    x.clearRect(0, 0, W, H);
    // 【真机乱码修复】音乐面板只显示中英歌词，字体栈只用 JarvisCN + 系统 CJK 兜底。
    // 不要混入 JarvisIntl：其 latin subset 声明了宽 unicode-range，真机 WebView 字体
    // 加载竞态时会把中文回退成拉丁字形轮廓（表现为 "THW WKIN" 乱码）。多语种只在
    // 粒子造型 preset 里用 JarvisIntl，音乐面板不需要。
    const stack = "'JarvisCN','Noto Sans SC','Noto Sans CJK SC','PingFang SC','Microsoft YaHei',sans-serif";
    const buttons = [];
    const ac = accentCss();

    // ============ 左：圆角方形封面（3 单位 ≈ 300；圆角 ≈ 40 = 边长 0.13）============
    // 封面垂直范围 120..420，右侧文字严格约束在此高度内
    const CX = 44, CY = 120, CS = 300, CR = 40;
    const cover = track.cover || '';
    roundRectPath(x, CX, CY, CS, CS, CR);
    x.fillStyle = 'rgba(40,120,170,0.20)'; x.fill();
    x.strokeStyle = SKIN.frame; x.lineWidth = 3; x.stroke();
    if (cover) {
      drawNotePlaceholder(x, CX, CY, CS, stack);
      const img = new Image();
      img.onload = () => {
        try {
          x.save(); roundRectPath(x, CX, CY, CS, CS, CR); x.clip();
          x.drawImage(img, CX, CY, CS, CS); x.restore();
          x.strokeStyle = SKIN.frame; x.lineWidth = 3;
          roundRectPath(x, CX, CY, CS, CS, CR); x.stroke();
          if (ST.active && ST.track === track) resample(cvs, buttons, true);
        } catch (_) {}
      };
      img.src = cover;
    } else {
      drawNotePlaceholder(x, CX, CY, CS, stack);
    }

    // ============ 右侧区域：所有文字约束在封面高度 120..420 内 ============
    const RX = 380, RW = 470;
    x.textAlign = 'left'; x.textBaseline = 'top';

    // —— 歌名 / 歌手 ——
    const title = String(track.title || '未知曲目').slice(0, 22);
    const artist = String(track.artist || '').slice(0, 28);
    x.font = 'bold 34px ' + stack; x.fillStyle = SKIN.title;
    x.fillText(title, RX, 126);
    x.font = '19px ' + stack; x.fillStyle = SKIN.artist;
    x.fillText(artist + (track.album ? '  ·  ' + String(track.album).slice(0, 16) : ''), RX + 2, 166);

    // —— 实时歌词（进度条上方，最多 3 行，行高 36）——
    let lyric = String(track.lyric || '').trim();
    if (!lyric) lyric = (track.title ? '♪ ' + track.title + (track.artist ? ' — ' + track.artist : '') : '♪ 正在播放');
    const lines = wrapText(x, lyric, RW, '26px ' + stack, 3);
    x.font = '26px ' + stack; x.fillStyle = SKIN.lyric;
    lines.forEach((ln, i) => x.fillText(ln, RX + 2, 198 + i * 36));

    // —— 播放进度条（底槽常驻保证采样槽位稳定）——
    const PBX = RX, PBY = 312, PBW = RW, PBH = 10;
    roundRectPath(x, PBX, PBY, PBW, PBH, 5);
    x.fillStyle = 'rgba(127,219,255,0.42)'; x.fill();
    const dur = ST.duration || Number(track.duration) || 0;
    const pos = ST.progress || Number(track.position) || 0;
    if (dur > 0 && pos > 0) {
      const ratio = clamp(pos / dur, 0, 1);
      roundRectPath(x, PBX, PBY, Math.max(PBH, PBW * ratio), PBH, 5);
      x.fillStyle = ac; x.fill();                    // 已播放段：跟随图标主色
      x.beginPath(); x.arc(PBX + PBW * ratio, PBY + PBH / 2, 8, 0, TAU);
      x.fillStyle = '#ffffff'; x.fill();
    }
    x.font = '18px ' + stack; x.fillStyle = SKIN.artist; x.textBaseline = 'top';
    x.textAlign = 'left';  x.fillText(fmtTime(pos), PBX, PBY + PBH + 6);
    x.textAlign = 'right'; x.fillText(fmtTime(dur), PBX + PBW, PBY + PBH + 6);

    // —— 三按钮：上一首 ◀ / 播放暂停 / 下一首 ▶（各 0.5 单位≈56，间距 28）——
    const BY = 350, BS = 56, gap = 28;
    const groupW = BS * 3 + gap * 2, startX = RX + (RW - groupW) / 2;
    const prevX = startX, playX = startX + BS + gap, nextX = playX + BS + gap;
    drawPrev(x, prevX, BY, BS, ac);
    drawPlayPause(x, playX, BY, BS, ST.playing, ac);
    drawNext(x, nextX, BY, BS, ac);
    buttons.push({ id: 'prev', x: prevX, y: BY, w: BS, h: BS });
    buttons.push({ id: 'play', x: playX, y: BY, w: BS, h: BS });
    buttons.push({ id: 'next', x: nextX, y: BY, w: BS, h: BS });
    // 【进度条热区】覆盖进度条并上下加高到 34px，支持点击/拖动跳转播放位置
    buttons.push({ id: 'seek', x: PBX, y: PBY - 12, w: PBW, h: 34 });
    x.font = '15px ' + stack; x.fillStyle = SKIN.artist; x.textAlign = 'center';
    x.fillText('上一首', prevX + BS / 2, BY + BS + 3);
    x.fillText('播放/暂停', playX + BS / 2, BY + BS + 3);
    x.fillText('下一首', nextX + BS / 2, BY + BS + 3);

    // —— 关闭键 ✕（右上角，粒子构成）——
    const CLX = 836, CLY = 26, CSZ = 46;
    drawClose(x, CLX, CLY, CSZ, ac);
    buttons.push({ id: 'close', x: CLX, y: CLY, w: CSZ, h: CSZ });

    return { cvs, buttons };
  }

  /** 毫秒 → mm:ss */
  function fmtTime(ms) {
    const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  function drawNotePlaceholder(x, CX, CY, CS, stack) {
    x.fillStyle = 'rgba(127,219,255,0.32)';
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = '140px ' + stack;
    x.fillText('♪', CX + CS / 2, CY + CS / 2);
  }
  function drawPrev(x, px, py, s, color) {
    x.fillStyle = color || SKIN.btn;
    x.beginPath(); x.moveTo(px + s * 0.62, py + 8); x.lineTo(px + s * 0.62, py + s - 8); x.lineTo(px + s * 0.2, py + s / 2); x.closePath(); x.fill();
    x.fillRect(px + s * 0.12, py + 8, s * 0.1, s - 16);
  }
  function drawNext(x, px, py, s, color) {
    x.fillStyle = color || SKIN.btn;
    x.beginPath(); x.moveTo(px + s * 0.38, py + 8); x.lineTo(px + s * 0.38, py + s - 8); x.lineTo(px + s * 0.8, py + s / 2); x.closePath(); x.fill();
    x.fillRect(px + s * 0.78, py + 8, s * 0.1, s - 16);
  }
  /** 播放/暂停：正在播放画暂停双竖线，暂停时画播放三角 */
  function drawPlayPause(x, px, py, s, playing, color) {
    x.fillStyle = color || SKIN.btnHot;
    if (playing) {
      const bw = s * 0.16, gap = s * 0.14;
      const total = bw * 2 + gap, left = px + (s - total) / 2;
      x.fillRect(left, py + 9, bw, s - 18);
      x.fillRect(left + bw + gap, py + 9, bw, s - 18);
    } else {
      x.beginPath();
      x.moveTo(px + s * 0.34, py + 9);
      x.lineTo(px + s * 0.34, py + s - 9);
      x.lineTo(px + s * 0.76, py + s / 2);
      x.closePath(); x.fill();
    }
  }
  function drawClose(x, px, py, s, color) {
    x.strokeStyle = color || SKIN.btnHot; x.lineWidth = Math.max(5, s * 0.1); x.lineCap = 'round';
    const m = s * 0.28;
    x.beginPath();
    x.moveTo(px + m, py + m); x.lineTo(px + s - m, py + s - m);
    x.moveTo(px + s - m, py + m); x.lineTo(px + m, py + s - m);
    x.stroke();
  }
  function wrapText(x, text, maxW, font, maxLines) {
    x.font = font;
    const out = [];
    const paras = String(text).split(/\n+/);
    for (const para of paras) {
      let line = '';
      for (const ch of para) {
        if (x.measureText(line + ch).width > maxW && line) { out.push(line); line = ch; if (out.length >= maxLines) break; }
        else line += ch;
      }
      if (out.length >= maxLines) break;
      if (line) out.push(line);
    }
    return out.slice(0, maxLines);
  }

  /** canvas → 彩色点云。animate=true 时设置 morph 目标，由 frame 缓动过去。 */
  function resample(cvs, buttons, animate) {
    if (!ST.geo) return;
    const W = cvs.width, H = cvs.height;
    const px = cvs.getContext('2d').getImageData(0, 0, W, H).data;
    const step = (typeof lowPower !== 'undefined' && lowPower) ? 4 : 3;
    const cand = [];
    for (let yy = 0; yy < H; yy += step) for (let xx = 0; xx < W; xx += step) {
      const i = (yy * W + xx) * 4;
      if (px[i + 3] > 90) cand.push([xx, yy, px[i] / 255, px[i + 1] / 255, px[i + 2] / 255]);
    }
    if (!cand.length) return;
    // 无放回均匀分配：采样顺序稳定 → 相邻帧同一序号粒子落在相邻位置，morph 天然呈「最近邻」移动
    const P = cand.length, q = Math.floor(ST.n / P), rem = ST.n % P;
    const GX = 0.7548776662466927, GY = 0.5698402909980532;
    const to = new Float32Array(ST.n * 3), toCol = new Float32Array(ST.n * 3), toSz = new Float32Array(ST.n);
    const sx = (R * 3.1) / W, sy = (R * 1.95) / H;
    let k = 0;
    for (let pi = 0; pi < P && k < ST.n; pi++) {
      const c = cand[pi], cnt = q + (pi < rem ? 1 : 0);
      for (let j2 = 0; j2 < cnt && k < ST.n; j2++, k++) {
        const fx = (j2 * GX + seedArr[k] * 0.02) % 1, fy = (j2 * GY + seedArr[k] * 0.02) % 1;
        to[k * 3]     = (c[0] + (fx - 0.5) * step - W / 2) * sx;
        to[k * 3 + 1] = -(c[1] + (fy - 0.5) * step - H / 2) * sy;
        to[k * 3 + 2] = (seedArr[k] * 2 - 1) * 0.06;
        // 【过曝修复】原 *1.25+0.05 会把暗部也抬亮、叠加后发白；降为 *0.92+0.02 保留层次。
        toCol[k * 3]     = Math.min(1, c[2] * 0.92 + 0.02);
        toCol[k * 3 + 1] = Math.min(1, c[3] * 0.92 + 0.02);
        toCol[k * 3 + 2] = Math.min(1, c[4] * 0.92 + 0.02);
        toSz[k] = 0.7 + seedArr[k] * 1.5;
      }
    }
    const pos = ST.geo.attributes.position.array, col = ST.geo.attributes.aCol.array, sz = ST.geo.attributes.aS.array;
    if (animate && ST.home) {
      // 从当前（可能正在 morph 的）位置继续，平滑飞向新目标
      ST.from = new Float32Array(pos);
      ST.fromCol = new Float32Array(col);
      ST.home = to; ST.toCol = toCol;
      ST.morphT = 0; ST.morphing = true;
      sz.set(toSz); ST.geo.attributes.aS.needsUpdate = true;
    } else {
      pos.set(to); col.set(toCol); sz.set(toSz);
      ST.home = to; ST.toCol = toCol;
      ST.from = null; ST.fromCol = null; ST.morphing = false;
      markNeedsUpdate();
    }

    // 同步 DOM 透明热区（canvas 坐标 → 屏幕坐标）
    if (buttons) {
      ST.buttons = buttons.map(b => {
        const p = canvasPointToScreen(b.x + b.w / 2, b.y + b.h / 2, W, H, b.w, b.h);
        return { id: b.id, sx: p.x, sy: p.y, sw: p.w, sh: p.h };
      });
      positionButtons();
    }
  }

  /** canvas 像素坐标 → 屏幕 CSS 坐标 */
  function canvasPointToScreen(px, py, W, H, bw, bh) {
    bw = bw || 56; bh = bh || 56;
    const wx = (px - W / 2) * (R * 3.1 / W);
    const wy = -(py - H / 2) * (R * 1.95 / H);
    const v = new THREE.Vector3(wx, wy, 0).project(camera);
    const denom = 2 * Math.tan(camera.fov * PI / 360) * camera.position.z;
    return {
      x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight,
      w: bw * (R * 3.1 / W) / denom * innerHeight,
      h: bh * (R * 1.95 / H) / denom * innerHeight
    };
  }

  /** DOM 只做全透明点击热区，不渲染任何可见样式（图标完全由粒子构成） */
  function ensureButtons() {
    if (ST.btnPrev) return;
    const mk = (id) => {
      const b = document.createElement('button');
      b.id = 'musicBtn_' + id; b.className = 'music-hot-' + id;
      b.setAttribute('aria-label', id);
      b.style.cssText = 'position:fixed;z-index:1260;display:none;align-items:center;justify-content:center;' +
        'border:0;padding:0;margin:0;background:transparent;color:transparent;font-size:0;outline:none;' +
        'cursor:pointer;touch-action:none;-webkit-tap-highlight-color:transparent';
      // 【点击修复·关键】旧版在 pointerdown 里 e.preventDefault()，会阻止浏览器合成 click/pointerup 的
      // 默认行为，真机 WebView 上导致 click 根本不触发 → 播放/暂停/切歌全无效。
      // 现在：pointerdown 只阻断冒泡（防画布拖动），不 preventDefault；用 click 处理点击，
      // 进度条 seek 额外用 pointermove（按住拖动）实时跳转。
      b.addEventListener('pointerdown', e => { e.stopPropagation(); });
      b.addEventListener('click', e => { e.stopPropagation(); onButton(id, e); });
      if (id === 'seek') {
        let dragging = false;
        b.addEventListener('pointerdown', e => {
          dragging = true;
          try { b.setPointerCapture(e.pointerId); } catch (_) {}
          onSeek(e);
        });
        b.addEventListener('pointermove', e => { if (dragging) onSeek(e); });
        const stop = () => { dragging = false; };
        b.addEventListener('pointerup', stop);
        b.addEventListener('pointercancel', stop);
      }
      document.body.appendChild(b);
      return b;
    };
    ST.btnPrev = mk('prev');
    ST.btnPlay = mk('play');
    ST.btnNext = mk('next');
    ST.btnClose = mk('close');
    ST.btnSeek = mk('seek');
  }

  function positionButtons() {
    if (!ST.btnPrev) return;
    const show = ST.visible;
    for (const b of ST.buttons) {
      let el = null;
      if (b.id === 'prev') el = ST.btnPrev;
      else if (b.id === 'play') el = ST.btnPlay;
      else if (b.id === 'next') el = ST.btnNext;
      else if (b.id === 'close') el = ST.btnClose;
      else if (b.id === 'seek') el = ST.btnSeek;
      if (!el) continue;
      el.style.display = show ? 'block' : 'none';
      const w = Math.max(44, b.sw), h = Math.max(44, b.sh);
      el.style.left = (b.sx - w / 2) + 'px';
      el.style.top = (b.sy - h / 2) + 'px';
      el.style.width = w + 'px';
      el.style.height = h + 'px';
    }
  }

  function onButton(id, e) {
    if (id === 'close') { hide(true); return; }
    if (id === 'seek') { onSeek(e); return; }
    const action = id === 'play' ? 'toggle' : id;
    if (id === 'play') { ST.playing = !ST.playing; rebuild(true); }  // 粒子图标平滑翻转
    try { window.JarvisBridge && JarvisBridge.post(JSON.stringify({ type: 'music_control', action: action })); } catch (_) {}
  }

  /** 进度条点击/拖动：由热区在屏幕上的位置换算播放比例 → 发送 seek 到原生媒体控制。 */
  function onSeek(e) {
    if (!e || !ST.btnSeek || !ST.duration || ST.duration <= 0) return;
    const r = ST.btnSeek.getBoundingClientRect();
    if (r.width <= 0) return;
    const ratio = clamp((e.clientX - r.left) / r.width, 0, 1);
    const pos = Math.round(ratio * ST.duration);
    ST.progress = pos;
    if (ST.track) ST.track.position = pos;
    _lastProgPct = -1;              // 强制下一次进度推送重绘
    rebuild(true);                  // 进度条粒子平滑移动
    try { window.JarvisBridge && JarvisBridge.post(JSON.stringify({ type: 'music_control', action: 'seek', position: pos })); } catch (_) {}
  }

  function rebuild(animate) {
    if (!ST.track || !ST.group) return;
    const b = buildPanel(ST.track);
    resample(b.cvs, b.buttons, animate);
  }

  /** 显示面板。track={title,artist,album,lyric,cover,appIcon,duration,position,playing} */
  function show(track) {
    if (track && track._fontRetried) { /* 已经等过字体 */ }
    else if (!cnFontReady() && document.fonts && document.fonts.load) {
      Promise.resolve(document.fonts.load('400 44px JarvisCN', '歌词上一首下一首')).catch(() => {}).then(() => {
        const t2 = Object.assign({}, track, { _fontRetried: true });
        try { show(t2); } catch (_) {}
      });
      return { ok: true, pending_font: true, note: '字体加载中，就绪后自动显示面板' };
    }
    ensureLayer(); ensureButtons();
    track = track || {};
    ST.track = track;
    ST.duration = Number(track.duration) || 0;
    ST.progress = Number(track.position) || 0;
    ST.playing = !!track.playing;
    ST.accent = ACCENT_DEFAULT.slice();
    _accentSrc = '';
    // 与粒子造型互斥
    try { if (window.PRESETS && PRESETS.isActive && PRESETS.isActive()) PRESETS.reset(); } catch (_) {}
    try { if (window.PRESETS && PRESETS.setHostVisible) PRESETS.setHostVisible(false); } catch (_) {}

    rebuild(false);                 // 首帧直接落位
    refreshAccent(track);           // 异步提取图标/封面主色 → 平滑染色
    ST.group.visible = true;
    ST.visible = true; ST.active = true; ST.phase = 'in'; ST.t = 0; ST.alpha = 0;
    ST.mat.uniforms.uAlpha.value = 0;
    // 【全屏粒子云】面板显示时左右侧栏向两侧滑出，把整屏让给中央粒子
    try { document.body.classList.add('fullcloud'); } catch (_) {}
    positionButtons();
    return { ok: true, shown: true, title: track.title || '', artist: track.artist || '' };
  }

  /** 更新歌词/曲目（面板已显示时热更新；未显示时只静默缓存，绝不自动弹出） */
  function update(track) {
    const t = track || {};
    const oldCover = ST.track && ST.track.cover, oldIcon = ST.track && ST.track.appIcon;
    ST.track = {
      title: t.title != null ? t.title : (ST.track && ST.track.title) || '',
      artist: t.artist != null ? t.artist : (ST.track && ST.track.artist) || '',
      album: t.album != null ? t.album : (ST.track && ST.track.album) || '',
      lyric: t.lyric != null ? t.lyric : (ST.track && ST.track.lyric) || '',
      cover: t.cover != null ? t.cover : oldCover || '',
      appIcon: t.appIcon != null ? t.appIcon : oldIcon || '',
      duration: t.duration != null ? t.duration : (ST.track && ST.track.duration) || 0,
      position: t.position != null ? t.position : (ST.track && ST.track.position) || 0,
      playing: t.playing != null ? t.playing : (ST.track && ST.track.playing) || false
    };
    if (t.duration != null) ST.duration = Number(t.duration) || 0;
    if (t.position != null) ST.progress = Number(t.position) || 0;
    if (t.playing != null) ST.playing = !!t.playing;
    if (!ST.visible) return { ok: true, cached: true, shown: false };  // 不自动弹
    rebuild(true);                  // 歌词变化 → 粒子飞向新位置
    refreshAccent(ST.track);
    return { ok: true, updated: true };
  }

  /** 隐藏面板。byUser=true 时回执给原生同步状态。 */
  function hide(byUser) {
    if (!ST.visible) return { ok: true, idle: true };
    ST.visible = false; ST.phase = 'out'; ST.t = 0;
    positionButtons();
    // 【全屏粒子云】面板关闭时，若没有 AI 造型在显示则恢复左右侧栏
    try {
      if (!(window.PRESETS && PRESETS.isActive && PRESETS.isActive()))
        document.body.classList.remove('fullcloud');
    } catch (_) {}
    try { if (window.PRESETS && PRESETS.setHostVisible && !(PRESETS.isActive && PRESETS.isActive())) PRESETS.setHostVisible(true); } catch (_) {}
    if (byUser) {
      try { window.JarvisBridge && JarvisBridge.post(JSON.stringify({ type: 'music_result', visible: false })); } catch (_) {}
    }
    return { ok: true, hidden: true };
  }

  function frame(dt) {
    // 粒子 morph：按缓动曲线从 from → home
    if (ST.morphing && ST.home && ST.from && ST.fromCol && ST.toCol) {
      ST.morphT += dt;
      const p = clamp(ST.morphT / ST.morphDur, 0, 1);
      const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;  // easeInOutCubic
      const pos = ST.geo.attributes.position.array, col = ST.geo.attributes.aCol.array;
      const A = ST.from, B = ST.home, C = ST.fromCol, D = ST.toCol;
      for (let i = 0; i < pos.length; i++) {
        pos[i] = A[i] + (B[i] - A[i]) * e;
        col[i] = C[i] + (D[i] - C[i]) * e;
      }
      markNeedsUpdate();
      if (p >= 1) { ST.morphing = false; ST.from = null; ST.fromCol = null; }
    }
    // 鼓点衰减独立于面板可见性
    if (ST.beat > 0) ST.beat = Math.max(0, ST.beat - dt * 3.4);
    if (!ST.group || !ST.group.visible) return;
    ST.t += dt;
    const target = ST.visible ? 1 : 0;
    if (ST.phase === 'in' || ST.phase === 'out') {
      ST.alpha += (target - ST.alpha) * Math.min(1, dt * 4);
      if (Math.abs(ST.alpha - target) < 0.02) {
        ST.alpha = target;
        if (!ST.visible) {
          ST.group.visible = false; ST.active = false; ST.phase = 'idle';
          try { if (window.PRESETS && PRESETS.setHostVisible && !(PRESETS.isActive && PRESETS.isActive())) PRESETS.setHostVisible(true); } catch (_) {}
        } else ST.phase = 'on';
      }
    }
    ST.mat.uniforms.uAlpha.value = ST.alpha;
    ST.mat.uniforms.uBeat.value = ST.beatOn ? ST.beat : 0;
  }

  /** 播放进度：原生每 1 秒推来的 position/duration/playing */
  let _lastProgPct = -1;
  function onProgress(m) {
    const dur = Number(m.duration) || ST.duration || 0;
    const pos = Number(m.position) || 0;
    const playing = m.playing != null ? !!m.playing : ST.playing;
    const pct = dur > 0 ? Math.round(pos / dur * 100) : 0;
    const changed = pct !== _lastProgPct || playing !== ST.playing;
    ST.duration = dur; ST.progress = pos; ST.playing = playing;
    if (ST.track) { ST.track.duration = dur; ST.track.position = pos; ST.track.playing = playing; }
    if (!ST.visible || !changed) return { ok: true, cached: !ST.visible, progress: pct };
    _lastProgPct = pct;
    rebuild(true);                  // 进度条/播放图标平滑过渡
    return { ok: true, updated: true, progress: pct };
  }

  /** 鼓点：由原生 BeatDetector 推来的节拍脉冲（strength 0..1） */
  function onBeat(m) {
    const on = m.enabled !== false;
    ST.beatOn = on;
    if (!on) { ST.beat = 0; ST.beatMode = 'off'; return { ok: true, beat_on: false }; }
    const s = clamp(Number(m.strength) || 0.7, 0.1, 1);
    ST.beat = Math.max(ST.beat, s);
    ST.beatBpm = Number(m.bpm) || 0;
    ST.beatMode = m.mode || 'simulated';
    ST.beatCount++;
    return { ok: true, beat_on: true, strength: s, bpm: ST.beatBpm, count: ST.beatCount };
  }

  function onMessage(m) {
    const a = m.action || 'show';
    if (a === 'show') {
      return show({
        title: m.title, artist: m.artist, album: m.album,
        lyric: m.lyric, cover: m.cover, appIcon: m.appIcon,
        duration: m.duration, position: m.position, playing: m.playing
      });
    }
    if (a === 'update') return update({
      title: m.title != null ? m.title : (ST.track && ST.track.title),
      artist: m.artist != null ? m.artist : (ST.track && ST.track.artist),
      album: m.album != null ? m.album : (ST.track && ST.track.album),
      lyric: m.lyric != null ? m.lyric : (ST.track && ST.track.lyric),
      cover: m.cover != null ? m.cover : (ST.track && ST.track.cover),
      appIcon: m.appIcon != null ? m.appIcon : (ST.track && ST.track.appIcon),
      duration: m.duration, position: m.position, playing: m.playing
    });
    if (a === 'hide' || a === 'close') return hide(false);
    if (a === 'progress') return onProgress(m);
    if (a === 'beat') return onBeat(m);
    if (a === 'beat_config') {
      ST.beatOn = m.enabled !== false;
      if (!ST.beatOn) ST.beat = 0;
      return { ok: true, beat_on: ST.beatOn };
    }
    if (a === 'control_result') return { ok: true, control_ok: m.ok };
    return { ok: false, error: '未知 music action: ' + a };
  }

  addEventListener('resize', () => { if (ST.visible) rebuild(false); });

  window.MUSIC = {
    show, update, hide, frame, onMessage, onBeat,
    isVisible: () => ST.visible,
    current: () => ST.track,
    beatStatus: () => ({ on: ST.beatOn, mode: ST.beatMode, bpm: ST.beatBpm, count: ST.beatCount }),
    beatPulse: () => ST.beatOn ? ST.beat : 0
  };
  window.__JARVIS_MUSIC__ = window.MUSIC;
})();
/* music>> */
