/* ============================================================================
 * Ella · Liquid Glass 运行时（liquid-glass.js）
 * ----------------------------------------------------------------------------
 * 职责：
 *  1. 注入一个共享的 SVG 折射滤镜（feDisplacementMap + 色散），供需要
 *     “边缘放大镜”效果的玻璃面使用（控制台 / 设置弹窗）。
 *  2. 暴露全局开关，方便在设置页或控制台里一键切换液态玻璃效果。
 *  3. 不改动任何现有 DOM / 事件 / 业务逻辑，纯增强层。
 *
 * 说明：Chromium 支持在 backdrop-filter 里用 SVG filter 做真实折射；
 *       不支持的浏览器会自动降级到 CSS 磨砂（见 liquid-glass.css）。
 * ========================================================================== */

const SVG_NS = "http://www.w3.org/2000/svg";

/** 注入 SVG 折射滤镜定义（幂等） */
export function installLiquidGlassFilters() {
  if (document.getElementById("lg-filters")) return;

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.id = "lg-filters";
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";

  svg.innerHTML = `
    <defs>
      <!-- 位移贴图：用径向渐变构造“中心平、边缘陡”的折射剖面，
           模拟真实玻璃边缘把背景拉伸/放大的效果 -->
      <radialGradient id="lg-displace-grad" cx="50%" cy="50%" r="50%">
        <stop offset="0%"   stop-color="rgb(128,128,255)" />
        <stop offset="62%"  stop-color="rgb(128,128,128)" />
        <stop offset="88%"  stop-color="rgb(150,110,128)" />
        <stop offset="100%" stop-color="rgb(80,180,180)" />
      </radialGradient>
      <image id="lg-displace-img" width="256" height="256" />

      <filter id="lg-refraction" x="-10%" y="-10%" width="120%" height="120%"
              color-interpolation-filters="sRGB">
        <feImage href="#lg-displace-grad" result="disp"
                 x="0" y="0" width="256" height="256" preserveAspectRatio="none" />
        <feGaussianBlur in="disp" stdDeviation="1.2" result="dispSoft" />
        <feDisplacementMap in="SourceGraphic" in2="dispSoft" scale="18"
                           xChannelSelector="R" yChannelSelector="G"
                           result="refracted" />
      </filter>

      <!-- 色散版（RGB 轻微错位，模拟玻璃边缘的彩虹边） -->
      <filter id="lg-refraction-disperse" x="-10%" y="-10%" width="120%" height="120%"
              color-interpolation-filters="sRGB">
        <feImage href="#lg-displace-grad" result="disp"
                 x="0" y="0" width="256" height="256" preserveAspectRatio="none" />
        <feGaussianBlur in="disp" stdDeviation="1.5" result="dispSoft" />
        <feColorMatrix in="SourceGraphic" type="matrix"
          values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="rOnly" />
        <feColorMatrix in="SourceGraphic" type="matrix"
          values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="gOnly" />
        <feColorMatrix in="SourceGraphic" type="matrix"
          values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="bOnly" />
        <feDisplacementMap in="rOnly" in2="dispSoft" scale="20"
                           xChannelSelector="R" yChannelSelector="G" result="rD" />
        <feDisplacementMap in="gOnly" in2="dispSoft" scale="18"
                           xChannelSelector="R" yChannelSelector="G" result="gD" />
        <feDisplacementMap in="bOnly" in2="dispSoft" scale="16"
                           xChannelSelector="R" yChannelSelector="G" result="bD" />
        <feBlend in="rD" in2="gD" mode="screen" result="rg" />
        <feBlend in="rg" in2="bD" mode="screen" />
      </filter>
    </defs>`;

  (document.head || document.documentElement).appendChild(svg);
}

/** 把折射滤镜应用到主要玻璃面（可选增强，默认轻微） */
export function applyRefraction(enabled = true) {
  const targets = document.querySelectorAll(".console, .settings-modal");
  targets.forEach((el) => {
    if (enabled) {
      el.style.setProperty("--lg-filter", "url(#lg-refraction)");
    } else {
      el.style.removeProperty("--lg-filter");
    }
  });
  document.body.classList.toggle("lg-refract-on", enabled);
}

/** 总开关：开/关液态玻璃 */
export function setLiquidGlass(enabled) {
  document.body.classList.toggle("lg-off", !enabled);
  try { localStorage.setItem("ella_lg_enabled", enabled ? "1" : "0"); } catch {}
}

export function isLiquidGlassEnabled() {
  try { return localStorage.getItem("ella_lg_enabled") !== "0"; } catch { return true; }
}

/** 初始化 */
export function initLiquidGlass() {
  // 环境光晕默认开启（让玻璃折射有内容）
  document.body.classList.add("lg-ambient");
  installLiquidGlassFilters();
  if (!isLiquidGlassEnabled()) document.body.classList.add("lg-off");

  // 暴露给控制台/设置页调用
  window.EllaLiquidGlass = {
    set: setLiquidGlass,
    isEnabled: isLiquidGlassEnabled,
    refraction: applyRefraction,
  };
}

// 模块加载即初始化（DOM 就绪后）
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initLiquidGlass, { once: true });
} else {
  initLiquidGlass();
}
