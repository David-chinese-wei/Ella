'use strict';

function applySkin(id, now) {
  const sk = SKINS.find(k => k.id === id) || SKINS[0];
  SK.id = sk.id; document.body.dataset.skin = sk.id;
  try { localStorage.setItem('jarvis.skin', sk.id); } catch (_) {}
  const root = document.documentElement.style;
  for (const [r, v] of Object.entries(sk.roles)) { root.setProperty('--sk-' + r, v); SKC[r] = v; }
  skinBgBuild(sk.bg);
  skCoreSet(sk.coreKind || null);
  /* three.js colours: ease the core over ~1.2 s so a switch feels like the core changing mood, not a cut */
  const from = { w: U.uSkW.value.toArray(), c: U.uSkC.value.toArray(), n: U.uSkN.value.toArray(), rib: U.uC.value.map(v => v.toArray()), a: U.uA.value.map(v => v.toArray()) };
  const to = { w: sk.core.warm, c: sk.core.cool, n: sk.core.neb, rib: SK_RIB0.map(c => skMap(c, sk)), a: SK_A0.map(a => [a[0], a[1] * (sk.core.flat ? 0.5 : 1), a[2] * (sk.core.flat || 1), a[3]]) };
  const t0 = performance.now(), dur = now ? 1 : 1200;
  cancelAnimationFrame(SK.anim);
  const lerp = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / dur), e = k * k * (3 - 2 * k);
    U.uSkW.value.fromArray(lerp(from.w, to.w, e)); U.uSkC.value.fromArray(lerp(from.c, to.c, e)); U.uSkN.value.fromArray(lerp(from.n, to.n, e));
    U.uC.value.forEach((v, i) => v.fromArray(lerp(from.rib[i], to.rib[i], e)));
    U.uA.value.forEach((v, i) => v.fromArray(lerp(from.a[i], to.a[i], e)));
    if (k < 1) SK.anim = requestAnimationFrame(step);
  };
  step();
  /* plain three.js materials (orbits, their nodes, rain): remember the old colour once, re-tint from it */
  const tint = (mat) => { if (!mat || !mat.color) return; if (!SK.orig.has(mat)) SK.orig.set(mat, mat.color.toArray()); mat.color.fromArray(skMap(SK.orig.get(mat), sk)); };
  orbits.traverse(o => { if (o.material) tint(o.material); });
  tint(rainM); tint(rpM);
  /* agent rows bake their colour in at build time */
  try { AGENTS.forEach(a => { if (!a.el) return; a.el.style.setProperty('--c', a.c); const r = a.el.querySelector('.ring'); if (r) r.style.color = a.c; }); } catch (_) {}
  skinPickSync();
}
/* skins whose centre is still the embedded original stay out of the rotation and picker until they are rewritten */
const SK_DONE = ['forge', 'neural', 'nebula', 'ion', 'works', 'factory', 'spider', 'ops'];
const skReady = sk => !sk.coreKind || SK_DONE.includes(sk.coreKind);
function skinNext(dir = 1) { const L = SKINS.filter(skReady); const i = L.findIndex(k => k.id === SK.id); const sk = L[(i + dir + L.length) % L.length]; applySkin(sk.id); skinToast(sk); }
function skinToast(sk) { let el = $('#skinToast'); if (!el) { el = Object.assign(document.createElement('div'), { id: 'skinToast' }); document.body.appendChild(el); }
  el.textContent = `皮肤 · ${sk.name}  ${sk.en}`; el.classList.add('on'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('on'), 1600); }
function skinCommand(m) {
  if (m.id === 'next') return skinNext(1);
  const sk = SKINS.find(k => k.id === m.id || k.name === m.id);
  if (sk && skReady(sk)) { applySkin(sk.id); skinToast(sk); }
}
/* picker: menu > 皮肤 */
const skinPick = Object.assign(document.createElement('div'), { id: 'skinPick', hidden: true });
skinPick.innerHTML = '<div class="hd"><span>皮肤</span><small>按 T 键轮换 · 选择会被记住</small></div>' + SKINS.filter(skReady).map(sk => {
  const r = sk.roles;
  return `<button type="button" data-skin="${sk.id}" aria-pressed="false"><span class="sw"><i style="background:rgb(${r.bg})"></i><i style="background:rgb(${r.pri})"></i><i style="background:rgb(${r.acc})"></i><i style="background:rgb(${r.ink0})"></i></span><b>${sk.name}</b><em>${sk.en}</em></button>`;
}).join('');
document.body.appendChild(skinPick);
function skinPickSync() { skinPick.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.skin === SK.id))); const mb = $('#btnSkin b'); if (mb) mb.textContent = (SKINS.find(k => k.id === SK.id) || SKINS[0]).name; }
skinPick.addEventListener('click', e => { const b = e.target.closest('button[data-skin]'); if (b) { applySkin(b.dataset.skin); skinPickSync(); } });
{
  const btn = Object.assign(document.createElement('button'), { type: 'button', id: 'btnSkin' });
  btn.innerHTML = '皮肤<b>默认</b>';
  $('#menuPop').appendChild(btn);
  btn.addEventListener('click', e => { e.stopPropagation(); skinPick.hidden = !skinPick.hidden; $('#menuPop').hidden = true; });
  document.addEventListener('click', e => { if (!skinPick.hidden && !e.target.closest('#skinPick') && !e.target.closest('#btnSkin')) skinPick.hidden = true; });
}
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const a = document.activeElement; if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return;
  if (e.key === 't' || e.key === 'T') skinNext(e.shiftKey ? -1 : 1);
  else if (e.key === 'Escape') skinPick.hidden = true;
});
window.applySkin = applySkin;

/* ============================================================================
 * 【Ella 控制粒子云颜色】window.__JARVIS_SET_CLOUD_COLOR__(spec)
 * 直接作用常驻云（core.js 的 U.uC / U.uSkW / U.uSkC），默认视角即可见效果。
 * 支持：任意单色（色名或 #RRGGBB）、混合色（多色用 + , 、 和 & 分隔，沿丝带渐变）、
 *       彩虹（rainbow）、恢复默认（default / 默认 / 空）。
 * 恢复默认复用 applySkin('jarvis')——它已保存并回填原始配色，是最干净的复位路径。
 * ========================================================================== */
(function () {
  const COLOR_NAMES = {
    '红':'#ff3b5c','红色':'#ff3b5c','red':'#ff3b5c',
    '蓝':'#3b9dff','蓝色':'#3b9dff','blue':'#3b9dff','天蓝':'#38c6ff','skyblue':'#38c6ff',
    '绿':'#3bff9e','绿色':'#3bff9e','green':'#3bff9e',
    '青':'#26f0e0','青色':'#26f0e0','cyan':'#26f0e0',
    '金':'#ffcc55','金色':'#ffcc55','gold':'#ffcc55','golden':'#ffcc55',
    '橙':'#ff8a3b','橙色':'#ff8a3b','orange':'#ff8a3b',
    '紫':'#b06bff','紫色':'#b06bff','purple':'#b06bff','violet':'#b06bff',
    '粉':'#ff6fa8','粉色':'#ff6fa8','pink':'#ff6fa8',
    '白':'#ffffff','白色':'#ffffff','white':'#ffffff',
    '黑':'#101828','黑色':'#101828','black':'#101828',
    '银':'#c9d6e5','灰色':'#9aa8bb','灰':'#9aa8bb','gray':'#9aa8bb','grey':'#9aa8bb',
  };
  function hex2rgb(h) {
    h = String(h).replace('#', '').trim();
    if (!/^[0-9a-f]{6}$/i.test(h)) return null;
    return [parseInt(h.slice(0,2),16)/255, parseInt(h.slice(2,4),16)/255, parseInt(h.slice(4,6),16)/255];
  }
  function resolve(token) {
    const t = String(token == null ? '' : token).trim();
    if (!t) return null;
    const low = t.toLowerCase();
    if (COLOR_NAMES[low]) return COLOR_NAMES[low];
    if (COLOR_NAMES[t]) return COLOR_NAMES[t];
    if (/^#?[0-9a-f]{6}$/i.test(t)) return '#' + t.replace('#', '');
    return null;
  }
  function hsv2rgb(h, s, v) {
    const i = Math.floor(h * 6), f = h * 6 - i;
    const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    return [[v,q,p,p,t,v][i%6], [t,v,v,q,p,p][i%6], [p,p,t,v,v,q][i%6]];
  }
  window.__JARVIS_SET_CLOUD_COLOR__ = function (spec) {
    const raw = String(spec == null ? '' : spec).trim();
    const low = raw.toLowerCase();
    // 恢复默认
    if (!raw || low === 'default' || low === 'reset' || raw === '默认' || raw === '恢复默认' || raw === '原色') {
      try { applySkin('jarvis', true); } catch (_) {}
      return { ok: true, color: 'default', message: '已恢复默认粒子云配色' };
    }
    // 彩虹：逐丝带铺满色相环
    if (low === 'rainbow' || low === 'rgb' || raw === '彩虹' || raw === '彩色') {
      const n = U.uC.value.length;
      for (let i = 0; i < n; i++) U.uC.value[i].fromArray(hsv2rgb(i / n, 0.72, 1));
      U.uSkW.value.fromArray(hsv2rgb(0, 0.72, 1));
      U.uSkC.value.fromArray(hsv2rgb(0.55, 0.72, 1));
      return { ok: true, color: 'rainbow', message: '粒子云已切换为彩虹色' };
    }
    // 单色 / 混合色
    const parts = raw.split(/\s*(?:\+|,|、|和|与|&|\/)\s*/).filter(Boolean);
    const rgbList = parts.map(resolve).map(hex2rgb).filter(Boolean);
    if (!rgbList.length) return { ok: false, error: '无法识别的颜色: ' + raw };
    const n = U.uC.value.length;
    if (rgbList.length === 1) {
      const c = rgbList[0];
      for (let i = 0; i < n; i++) U.uC.value[i].fromArray(c);
      U.uSkW.value.fromArray(c); U.uSkC.value.fromArray(c);
      return { ok: true, color: parts[0], message: '粒子云已切换为单色 ' + parts[0] };
    }
    // 多色渐变：沿丝带序号插值
    for (let i = 0; i < n; i++) {
      const t = (i / Math.max(1, n - 1)) * (rgbList.length - 1);
      const i0 = Math.floor(t), i1 = Math.min(rgbList.length - 1, i0 + 1), f = t - i0;
      const a = rgbList[i0], b = rgbList[i1];
      U.uC.value[i].fromArray([a[0]+(b[0]-a[0])*f, a[1]+(b[1]-a[1])*f, a[2]+(b[2]-a[2])*f]);
    }
    U.uSkW.value.fromArray(rgbList[0]);
    U.uSkC.value.fromArray(rgbList[rgbList.length - 1]);
    return { ok: true, color: parts.join('+'), message: '粒子云已切换为混合色 ' + parts.join('+') };
  };
})();

{ let id = 'jarvis'; try { id = localStorage.getItem('jarvis.skin') || 'jarvis'; } catch (_) {} if (!skReady(SKINS.find(k => k.id === id) || SKINS[0])) id = 'jarvis'; setTimeout(() => applySkin(id, true), 0); }
/* skins>> */
