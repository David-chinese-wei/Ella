/* ===========================================================================
 * 音乐封面取色 · Music Cover Color Extraction
 * ---------------------------------------------------------------------------
 * 从封面图提取主色调（类似尼莫取色），生成全屏液态玻璃扭曲背景。
 * 纯 canvas 实现，无外部依赖：
 *  1. 把封面图缩到小尺寸，按像素聚类取 3 个主色
 *  2. 过滤过暗/过亮/低饱和色，保证背景有辨识度
 *  3. 写入 CSS 变量 --music-c1/2/3，由 music-liquid.css 渲染扭曲渐变
 * 切歌时重新取色；取色关闭时使用指定壁纸。
 * =========================================================================== */

const MUSIC_BG_MODE_KEY = "ella-music-bg-mode";       // 'auto' | 'wallpaper'
const MUSIC_BG_WALLPAPER_KEY = "ella-music-bg-wallpaper"; // 壁纸 dataURL / 路径
const MUSIC_NIMO_ENABLED_KEY = "ella-music-nimo-enabled"; // 尼莫取色总开关（测试功能，可关闭）

/** 音乐尼莫取色总开关（默认关闭，需用户手动开启；关闭时不渲染取色背景层） */
export function getMusicColorEnabled() {
  try { return localStorage.getItem(MUSIC_NIMO_ENABLED_KEY) === "true"; }
  catch { return false; }
}

export function setMusicColorEnabled(enabled) {
  try {
    localStorage.setItem(MUSIC_NIMO_ENABLED_KEY, enabled ? "true" : "false");
    if (!enabled) {
      localStorage.removeItem("ella_music_color");
      localStorage.setItem(MUSIC_BG_MODE_KEY, "wallpaper");
      lastSignature = "";
      const root = document.documentElement;
      root.style.removeProperty("--music-c1");
      root.style.removeProperty("--music-c2");
      root.style.removeProperty("--music-c3");
    }
  } catch {}
  applyMode();
}

let backdropInited = false;
let lastSignature = "";

function getRoot() { return document.documentElement; }

/** 初始化全屏取色背景层（含 SVG 扭曲滤镜），幂等 */
export function initMusicColorBackdrop() {
  if (backdropInited || typeof document === "undefined") return;
  backdropInited = true;

  // SVG 液态扭曲滤镜
  if (!document.getElementById("music-liquid-warp-defs")) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.id = "music-liquid-warp-defs";
    svg.setAttribute("width", "0");
    svg.setAttribute("height", "0");
    svg.style.cssText = "position:absolute;width:0;height:0;pointer-events:none;";
    svg.innerHTML = `
      <defs>
        <filter id="music-liquid-warp" x="-20%" y="-20%" width="140%" height="140%">
          <feTurbulence type="fractalNoise" baseFrequency="0.008 0.012"
                       numOctaves="2" seed="7" result="noise">
            <animate attributeName="baseFrequency"
                     dur="24s" values="0.008 0.012;0.012 0.008;0.008 0.012"
                     repeatCount="indefinite"/>
          </feTurbulence>
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="90"
                             xChannelSelector="R" yChannelSelector="G"/>
          <feGaussianBlur stdDeviation="18"/>
        </filter>
      </defs>`;
    (document.body || document.documentElement).appendChild(svg);
  }

  // 背景层 DOM
  if (!document.getElementById("music-color-backdrop")) {
    const layer = document.createElement("div");
    layer.id = "music-color-backdrop";
    layer.className = "music-color-backdrop";
    layer.innerHTML = `
      <div class="mcb-layer">
        <div class="mcb-blob mcb-1"></div>
        <div class="mcb-blob mcb-2"></div>
        <div class="mcb-blob mcb-3"></div>
      </div>
      <div class="mcb-grain"></div>`;
    (document.body || document.documentElement).appendChild(layer);
  }
  applyMode();
}

/** 读取当前背景模式 */
export function getMusicBgMode() {
  try { return localStorage.getItem(MUSIC_BG_MODE_KEY) || "auto"; }
  catch { return "auto"; }
}

export function setMusicBgMode(mode) {
  try { localStorage.setItem(MUSIC_BG_MODE_KEY, mode); } catch {}
  applyMode();
}

export function getMusicWallpaper() {
  try { return localStorage.getItem(MUSIC_BG_WALLPAPER_KEY) || ""; }
  catch { return ""; }
}

export function setMusicWallpaper(dataUrl) {
  try { localStorage.setItem(MUSIC_BG_WALLPAPER_KEY, dataUrl || ""); } catch {}
  applyMode();
}

function applyMode() {
  const layer = document.getElementById("music-color-backdrop");
  if (!layer) return;
  if (!getMusicColorEnabled()) {
    // 关闭取色：整层隐藏并把主色变量清掉，避免残留上一首的颜色
    layer.hidden = true;
    layer.classList.remove("use-wallpaper");
    layer.style.backgroundImage = "";
    const root = getRoot();
    root.style.removeProperty("--music-c1");
    root.style.removeProperty("--music-c2");
    root.style.removeProperty("--music-c3");
    lastSignature = "";
    return;
  }
  layer.hidden = false;
  const mode = getMusicBgMode();
  if (mode === "wallpaper") {
    const wp = getMusicWallpaper();
    layer.classList.add("use-wallpaper");
    if (wp) layer.style.backgroundImage = `url("${wp}")`;
    else layer.style.backgroundImage = "";
  } else {
    layer.classList.remove("use-wallpaper");
    layer.style.backgroundImage = "";
  }
}

/** RGB 转 HSL，用于色彩过滤 */
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  let h = 0, s = 0;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return { h: h * 360, s, l };
}

/**
 * 按字符串（曲名/艺人）派生一组稳定主色，写入 CSS 变量。
 * 用于「无封面」场景：CSS 变量必须始终是合法值，
 * 否则 rgba(var(--music-c1), ...) 会解析成颜色关键字（Mag/invalid），
 * 整条 background 声明失效 → 音乐背景显示异常。
 * 同一首歌永远得到同一组颜色（hash 驱动）。
 */
export function deriveColorsFromText(text) {
  const str = String(text || "").trim();
  if (!str) return null;
  // FNV-1a 32bit hash
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  // 主色：由 hash 决定色相，固定中高饱和中亮度 → 保证玻璃背景下有辨识度
  const hue = h % 360;
  const hue2 = (hue + 40 + (h >> 8) % 60) % 360;
  const hue3 = (hue + 200 + (h >> 16) % 40) % 360;
  const hsl2rgb = (hh, s, l) => {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const hp = hh / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    let r = 0, g = 0, b = 0;
    if (hp < 1) [r, g, b] = [c, x, 0];
    else if (hp < 2) [r, g, b] = [x, c, 0];
    else if (hp < 3) [r, g, b] = [0, c, x];
    else if (hp < 4) [r, g, b] = [0, x, c];
    else if (hp < 5) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    const m = l - c / 2;
    return [
      Math.round((r + m) * 255),
      Math.round((g + m) * 255),
      Math.round((b + m) * 255),
    ];
  };
  return [
    hsl2rgb(hue, 0.52, 0.56),
    hsl2rgb(hue2, 0.48, 0.52),
    hsl2rgb(hue3, 0.42, 0.48),
  ];
}

/**
 * 【对比度保护】把取色亮度封顶到中等，避免浅色专辑封面（近白/浅粉/浅黄）被
 * 直接铺成大面积背景后把主页 UI 的对比度拉下来。保留色相与饱和度，只等比压暗
 * 加权亮度超过上限的部分；放回退派生色时也一并生效（所有路径都经过 applyColors）。
 * 返回 [r,g,b] 整数数组。
 */
function capLuminance(rgb, maxLum = 0.5) {
  const [r, g, b] = rgb;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum <= maxLum) return [r, g, b];
  const k = maxLum / lum;
  return [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v * k))));
}

/** 近似相对亮度（0..1），用于决定前景文字用深色还是浅色。 */
function relativeLuminance(rgb) {
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
}

/** 写入 CSS 变量（三分量必须是「逗号」分隔，见 music-liquid.css 注释） */
function applyColors(colors) {
  const root = getRoot();
  // 对比度封顶：主色/辅色压到中等亮度，背景不再过亮，主题文字保持清晰。
  const safe = colors.map(c => capLuminance(c, 0.5));
  root.style.setProperty("--music-c1", safe[0].join(", "));
  root.style.setProperty("--music-c2", safe[1].join(", "));
  root.style.setProperty("--music-c3", safe[2].join(", "));
  // 自适应前景色：播放键等「直接用取色做背景」的控件据此选深/浅文字，
  // 避免白字压在浅色渐变上几乎不可见。存三分量，CSS 用 rgb(var(...))。
  const lum = (relativeLuminance(safe[0]) + relativeLuminance(safe[2])) / 2;
  root.style.setProperty("--music-ink-safe", lum > 0.42 ? "26, 35, 48" : "255, 255, 255");
}

/**
 * 从图片 URL 提取主色（3 个），写入 CSS 变量。
 * @param {string} src 封面图地址（可为 dataURL / 本地路径 / http）
 * @param {string} signature 用于避免重复取色的签名（如 src+title）
 * @param {string} fallbackText 无封面时用于派生主色的文本（曲名+艺人）
 */
export async function extractCoverColors(src, signature = "", fallbackText = "") {
  if (!getMusicColorEnabled() || getMusicBgMode() !== "auto") return;
  const sig = signature || String(src);
  if (sig === lastSignature) return;

  // 无封面：直接用曲名派生稳定主色，保证背景永远有效
  if (!src) {
    const derived = deriveColorsFromText(fallbackText || sig);
    if (derived) {
      applyColors(derived);
      lastSignature = sig;
    }
    return;
  }

  const img = new Image();
  img.crossOrigin = "anonymous";
  const loaded = new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
  });
  try {
    img.src = src;
    await loaded;
  } catch {
    // 封面加载失败：退化到文字派生色，而不是留空让背景失效
    const derived = deriveColorsFromText(fallbackText || sig);
    if (derived) {
      applyColors(derived);
      lastSignature = sig;
    }
    return;
  }

  try {
    const c = document.createElement("canvas");
    const N = 32;
    c.width = N; c.height = N;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, N, N);
    const data = ctx.getImageData(0, 0, N, N).data;

    // 按色相分桶（12 桶），累加饱和度与亮度，取权重最高的 3 个色相
    const buckets = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0, n: 0 }));
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      if (a < 128) continue;
      const { h, s, l } = rgbToHsl(r, g, b);
      // 过滤过暗/过亮/低饱和，避免取到黑边或灰白
      if (l < 0.16 || l > 0.9 || s < 0.16) continue;
      const bin = Math.min(11, Math.floor(h / 30));
      const weight = s * (1 - Math.abs(l - 0.5));
      const bk = buckets[bin];
      bk.w += weight; bk.r += r; bk.g += g; bk.b += b; bk.n++;
    }
    const valid = buckets.filter(b => b.n > 0).sort((a, b) => b.w - a.w);
    if (!valid.length) {
      // 纯黑/纯白/纯灰封面：取不到有效色相 → 退化到文字派生色，
      // 否则会残留「上一首歌的颜色」甚至初始紫，看起来像取色异常。
      const derived = deriveColorsFromText(fallbackText || sig);
      if (derived) {
        applyColors(derived);
        lastSignature = sig;
      }
      return;
    }

    const colors = valid.slice(0, 3).map(b => [
      Math.round(b.r / b.n), Math.round(b.g / b.n), Math.round(b.b / b.n),
    ]);
    // 不足 3 个时用主色微调补足
    while (colors.length < 3) {
      const base = colors[0];
      colors.push(base.map(v => Math.max(0, Math.min(255, v + (colors.length * 26 - 26)))));
    }

    const root = getRoot();
    applyColors(colors);
    lastSignature = sig;

    // 切换脉冲动画
    const layer = document.getElementById("music-color-backdrop");
    if (layer) {
      layer.classList.add("switching");
      setTimeout(() => layer.classList.remove("switching"), 400);
    }
  } catch (e) {
    console.warn("[music-color] 取色失败:", e?.message || e);
    // 读取像素失败（跨域污染等）→ 同样退化到文字派生色，避免残留旧颜色
    const derived = deriveColorsFromText(fallbackText || sig);
    if (derived) {
      applyColors(derived);
      lastSignature = sig;
    }
  }
}
