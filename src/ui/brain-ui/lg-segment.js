/* ============================================================================
 * Ella · Liquid Glass 分段切换（lg-segment.js）
 * ----------------------------------------------------------------------------
 * 给「一框多选项」的横排控件加液态玻璃滑动覆盖层。
 * 目标控件（配置在 CONFIGS）：
 *   - .theme-switcher / .theme-dot     主题色点（静态）
 *   - .dp-tabs        / .dp-tab        说明页 Tab（JS 动态重建）
 *
 * 设计原则（务必保留）：
 *  1. 纯增强层：不改任何现有 DOM / 事件 / 业务逻辑。原有 click handler
 *     （applyTheme / loadTopic）照常工作，本模块只在视觉上叠加滑块。
 *  2. 拖动结束通过原生 el.click() 触发原有业务；active 变化由 MutationObserver
 *     观察并驱动滑块跟随，方向始终「业务 → 滑块」，不反向污染业务。
 *  3. 三层结构：填充(底 z1) → 文字图标(中 z4) → 边框(顶 z5)。
 *     色散只描边不盖字；文字/图标永远清晰。
 *  4. 可一键关闭：body.lg-off 下滑块隐藏，控件回到原始样式。
 *  5. 可降级：无 MutationObserver / 无 backdrop-filter 时安全跳过。
 * ========================================================================== */

const CONFIGS = [
  { key: "theme", container: ".theme-switcher", item: ".theme-dot", active: "active" },
  { key: "doc", container: ".dp-tabs", item: ".dp-tab", active: "dp-tab-active" },
];

const bound = new WeakSet();
const controllers = new Map();

function q(root, sel) { return Array.from(root.querySelectorAll(sel)); }

function attach(container, cfg) {
  if (bound.has(container)) return;
  bound.add(container);

  const state = { cfg, container, fillWrap: null, ringWrap: null, fill: null, ring: null, layers: [] };

  function ensureLayers() {
    let f = container.querySelector(":scope > .lg-fill-wrap");
    let r = container.querySelector(":scope > .lg-ring-wrap");
    if (!f) {
      f = document.createElement("div");
      f.className = "lg-fill-wrap";
      f.innerHTML = '<div class="lg-fill"></div>';
      container.insertBefore(f, container.firstChild);
    }
    if (!r) {
      r = document.createElement("div");
      r.className = "lg-ring-wrap";
      r.innerHTML = '<div class="lg-ring"></div>';
      container.appendChild(r);
    }
    state.fillWrap = f; state.fill = f.firstElementChild;
    state.ringWrap = r; state.ring = r.firstElementChild;
    state.layers = [state.fill, state.ring].filter(Boolean);

    container.classList.add("lg-seg");
    q(container, cfg.item).forEach((i) => i.classList.add("lg-seg-item"));

    // 让滑块垂直范围贴合内容（用容器的上内边距，色点/tab 都适用）
    const cs = getComputedStyle(container);
    const pt = parseFloat(cs.paddingTop) || 0;
    [f, r].forEach((w) => { w.style.top = pt + "px"; w.style.bottom = pt + "px"; });
  }

  function items() { return q(container, cfg.item); }
  function activeItem() {
    const its = items();
    return its.find((i) => i.classList.contains(cfg.active)) || its[0] || null;
  }

  function place(el, animate = true) {
    if (!el || !state.fillWrap || !state.ringWrap) return;
    const x = el.offsetLeft - container.clientLeft;
    const w = el.offsetWidth;
    [state.fillWrap, state.ringWrap].forEach((wrap) => {
      if (!animate) wrap.style.transition = "none";
      wrap.style.transform = "translateX(" + x + "px)";
      wrap.style.width = w + "px";
      if (!animate) { void wrap.offsetWidth; wrap.style.transition = ""; }
    });
  }

  function flash(cls) {
    state.layers.forEach((l) => {
      l.classList.remove("morph", "tap");
      void l.offsetWidth;
      l.classList.add(cls);
    });
  }

  // ---- 拖动（滑块在最顶层，作为拖拽手柄）----
  let dragging = false, startX = 0, startLeft = 0, moved = false, pending = -1;
  let suppressFlashUntil = 0;

  function onDown(e) {
    if (!state.ring) return;
    dragging = true; moved = false; pending = -1;
    const a = activeItem();
    startLeft = a ? a.offsetLeft - container.clientLeft : 0;
    startX = e.clientX;
    state.layers.forEach((l) => { l.classList.remove("morph", "tap"); l.classList.add("dragging"); });
    [state.fillWrap, state.ringWrap].forEach((w) => { w.style.transition = "none"; });
    try { state.ring.setPointerCapture && state.ring.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault();
  }

  function onMove(e) {
    if (!dragging) return;
    const its = items();
    if (!its.length) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 3) moved = true;
    const min = its[0].offsetLeft - container.clientLeft;
    const max = its[its.length - 1].offsetLeft - container.clientLeft;
    const cur = Math.max(min, Math.min(max, startLeft + dx));
    if (state.fillWrap) state.fillWrap.style.transform = "translateX(" + cur + "px)";
    if (state.ringWrap) state.ringWrap.style.transform = "translateX(" + cur + "px)";
    const center = cur + its[0].offsetWidth / 2;
    let near = 0, best = Infinity;
    its.forEach((el, j) => {
      const c = el.offsetLeft - container.clientLeft + el.offsetWidth / 2;
      const d = Math.abs(c - center);
      if (d < best) { best = d; near = j; }
    });
    pending = near;
    // 拖动中只移动滑块，不改任何选项 class —— 避免干扰业务与 observer
  }

  function onUp() {
    if (!dragging) return;
    dragging = false;
    state.layers.forEach((l) => l.classList.remove("dragging"));
    [state.fillWrap, state.ringWrap].forEach((w) => { w.style.transition = ""; });
    const its = items();
    if (moved && pending >= 0 && its[pending]) {
      // 触发原有业务逻辑（applyTheme / loadTopic），active 变化交给 observer 处理
      try { its[pending].click(); } catch (_) {}
      suppressFlashUntil = Date.now() + 350;
    }
    // 兜底：无论业务是否改变 active，都把滑块对齐到当前 active 项
    requestAnimationFrame(() => {
      place(activeItem(), true);
      if (Date.now() >= suppressFlashUntil) flash("morph");
      else setTimeout(() => flash("morph"), 360);
    });
  }

  // ---- 观察 active 变化 / 动态重建 ----
  function schedulePlace(animate) {
    requestAnimationFrame(() => {
      ensureLayers();
      place(activeItem(), animate);
      if (animate && Date.now() >= suppressFlashUntil) flash("tap");
    });
  }

  ensureLayers();
  requestAnimationFrame(() => requestAnimationFrame(() => place(activeItem(), false)));
  // 兜底：容器从隐藏到可见（如设置弹层打开）后布局才就绪，定时自愈校准滑块位置。
  // 仅在未拖动时对齐，绝不干扰用户正在进行的拖动。
  setInterval(() => {
    if (dragging) return;
    const a = activeItem();
    if (a && a.offsetWidth > 0 && state.fillWrap) {
      const expectedX = a.offsetLeft - container.clientLeft;
      const curW = parseFloat(state.fillWrap.style.width) || 0;
      if (Math.abs(curW - a.offsetWidth) > 1 || !state.fillWrap.style.transform) {
        place(a, false);
      } else if (state.fillWrap.style.transform !== "translateX(" + expectedX + "px)") {
        place(a, false);
      }
    }
  }, 400);

  if (typeof MutationObserver !== "undefined") {
    const mo = new MutationObserver((muts) => {
      let hit = false;
      for (const m of muts) {
        if (m.type === "childList") { hit = true; break; }
        if (m.type === "attributes" && m.attributeName === "class" &&
            m.target.classList && m.target.classList.contains(cfg.item)) { hit = true; break; }
      }
      if (hit) schedulePlace(true);
    });
    try {
      mo.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    } catch (_) {}
  }

  if (state.ring) {
    state.ring.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  window.addEventListener("resize", () => place(activeItem(), false));
  controllers.set(cfg.key, state);
}

function scanAndBind() {
  CONFIGS.forEach((cfg) => {
    q(document, cfg.container).forEach((c) => attach(c, cfg));
  });
}

/** 手动初始化（供外部调用，幂等） */
export function initLiquidSegments() { scanAndBind(); }

// 自动化初始化：模块加载时 + DOM 就绪后 + 若干兜底时机（覆盖动态渲染）
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    scanAndBind();
    setTimeout(scanAndBind, 120);
    setTimeout(scanAndBind, 600);
    setTimeout(scanAndBind, 1500);
  }, { once: true });
} else {
  scanAndBind();
  setTimeout(scanAndBind, 120);
}

// 全局兜底：监听 body 新增节点，出现新控件时再扫描（防抖）
if (typeof MutationObserver !== "undefined") {
  let scanQueued = false;
  const globalMo = new MutationObserver(() => {
    if (scanQueued) return;
    scanQueued = true;
    requestAnimationFrame(() => { scanQueued = false; scanAndBind(); });
  });
  const start = () => {
    try { globalMo.observe(document.body, { childList: true, subtree: true }); } catch (_) {}
  };
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
}
