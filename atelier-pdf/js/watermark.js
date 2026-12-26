// Filigrane (« COPIE », « CONFIDENTIEL »…) : un texte clair posé en travers de chaque page.
// Un seul objet par page ; sa position est recalculée à l'affichage et à l'enregistrement,
// il reste donc bien orienté même si la page est pivotée ensuite.
import { tr } from './i18n.js';
import { state, h, uid, commit, emit, toast, fmtPages, metricFont, sanitize, clamp } from './core.js';
import { modal } from './ui.js';

const KEY = 'atelierpdf.watermark';
const FONT = { font: 'helvetica', bold: true };
const SIZES = { s: 0.42, m: 0.62, l: 0.82 };

/** Emplacements du texte : { text, size, width, angle (sens horaire, degrés), at: [{ x, y }] (centres, repère de la page) }. */
export function watermarkLayout(o, p) {
  const font = metricFont({ ...FONT, text: o.text }), text = sanitize(o.text || '', font);
  const rot = ((p.rot % 360) + 360) % 360, dw = rot % 180 ? p.h : p.w, dh = rot % 180 ? p.w : p.h;
  const one = Math.max(0.1, font.widthOfTextAtSize(text, 1));
  const tilt = o.style === 'flat' ? 0 : Math.atan2(dh, dw);
  const k = SIZES[o.scale] || SIZES.m;
  let size, at;
  if (o.style === 'tile') {
    size = clamp(Math.min(dw, dh) * k * 0.42 / one, 8, 64);
    const sx = one * size + size * 2.2, sy = size * 4.5, R = Math.hypot(dw, dh) / 2 + sx, c = Math.cos(tilt), s = Math.sin(tilt);
    at = [];
    for (let j = -Math.ceil(R / sy); j <= Math.ceil(R / sy); j++) for (let i = -Math.ceil(R / sx); i <= Math.ceil(R / sx); i++) {
      const u = (i + (j & 1 ? 0.5 : 0)) * sx, v = j * sy, x = u * c + v * s, y = -u * s + v * c;
      if (Math.abs(x) < dw / 2 + sx / 2 && Math.abs(y) < dh / 2 + sx / 2) at.push([x, y]);
    }
  } else {
    const room = o.style === 'flat' ? dw : Math.hypot(dw, dh);
    size = Math.min(room * k / one, Math.min(dw, dh) * 0.32 * (k / SIZES.m));
    at = [[0, 0]];
  }
  // repère affiché (page éventuellement pivotée) → repère de la page
  const r = -rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return { text, size, width: one * size, angle: -tilt * 180 / Math.PI - rot, at: at.map(([x, y]) => ({ x: p.w / 2 + x * c - y * s, y: p.h / 2 + x * s + y * c })) };
}

/** Dessin à l'écran (SVG aux dimensions de la page). */
export function watermarkSvg(o, p) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), L = watermarkLayout(o, p);
  svg.setAttribute('viewBox', `0 0 ${p.w} ${p.h}`); svg.setAttribute('width', '100%'); svg.setAttribute('height', '100%');
  for (const c of L.at) {
    const t = document.createElementNS(NS, 'text');
    t.setAttribute('transform', `translate(${c.x} ${c.y}) rotate(${L.angle})`);
    t.setAttribute('x', -L.width / 2); t.setAttribute('y', L.size * 0.36);
    t.setAttribute('font-size', L.size); t.setAttribute('textLength', L.width); t.setAttribute('lengthAdjust', 'spacingAndGlyphs');
    t.setAttribute('fill', o.color); t.setAttribute('fill-opacity', o.opacity);
    t.textContent = L.text; svg.append(t);
  }
  return svg;
}

export function applyWatermark({ text, style = 'diagonal', scale = 'm', color = '#c2362f', opacity = 0.2, onlyIds = null }) {
  const pages = state.pages.filter(p => !onlyIds || onlyIds.has(p.id));
  for (const p of state.pages) p.objects = p.objects.filter(o => o.type !== 'watermark');
  for (const p of pages) p.objects.push({ id: uid(), type: 'watermark', x: 0, y: 0, w: p.w, h: p.h, text, style, scale, color, opacity });
  commit(); emit('objects-changed');
  return pages.length;
}
export function removeWatermark() {
  let n = 0;
  for (const p of state.pages) { const k = p.objects.length; p.objects = p.objects.filter(o => o.type !== 'watermark'); n += k - p.objects.length; }
  if (n) { commit(); emit('objects-changed'); }
  return n;
}

export function openWatermarkDialog() {
  const now = state.pages.flatMap(p => p.objects).find(o => o.type === 'watermark');
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch {}
  const opt = { text: tr('COPIE'), style: 'diagonal', scale: 'm', color: '#c2362f', opacity: 0.2, ...saved, ...(now ? { text: now.text, style: now.style, scale: now.scale, color: now.color, opacity: now.opacity } : {}) };
  const page = state.pages.find(p => p.id === state.currentPage) || state.pages[0];
  const seg = (key, list, label) => {
    const box = h('div', { class: 'seg wrap', role: 'group', 'aria-label': label }, ...list.map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(opt[key] === v), onclick: e => {
      opt[key] = v; box.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget))); draw(); } }, l)));
    return box;
  };
  const input = h('input', { class: 'input', value: opt.text, maxlength: 60, 'aria-label': 'Texte du filigrane', style: { width: '100%' }, oninput: () => { opt.text = input.value; draw(); } });
  const quick = h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '6px' } }, ...['COPIE', 'CONFIDENTIEL', 'BROUILLON', 'PROJET', 'SPÉCIMEN'].map(tr).map(t =>
    h('button', { class: 'btn small outline', type: 'button', onclick: () => { input.value = opt.text = t; draw(); } }, t)));
  const rot = page.rot % 180 !== 0, dw = rot ? page.h : page.w, dh = rot ? page.w : page.h, k = Math.min(170 / dw, 210 / dh);
  const view = h('div', { class: 'wm-preview', 'data-keep': '', 'aria-hidden': 'true', style: { width: dw * k + 'px', height: dh * k + 'px' } });
  const go = h('button', { class: 'btn primary', type: 'button' }, now ? 'Remplacer le filigrane' : 'Ajouter le filigrane');
  const draw = () => { go.disabled = !opt.text.trim(); view.replaceChildren(watermarkSvg(opt, { w: dw, h: dh, rot: 0 })); };
  const sel = state.selectedPages.size, only = h('input', { type: 'checkbox' });
  go.onclick = () => {
    opt.text = opt.text.trim(); if (!opt.text) return;
    try { localStorage.setItem(KEY, JSON.stringify(opt)); } catch {}
    const n = applyWatermark({ ...opt, onlyIds: sel && only.checked ? new Set(state.selectedPages) : null });
    m.close();
    toast(`Filigrane ajouté sur ${fmtPages(n)}. Pour le changer ou le retirer : menu ⋮ › Filigrane.`, { duration: 7000 });
  };
  const m = modal({ title: 'Filigrane', width: 640, body: [
    h('div', { class: 'wm-dialog' },
      h('div', { class: 'opts' },
        h('label', {}, 'Texte'), h('div', { style: { display: 'grid', gap: '8px' } }, input, quick),
        h('label', {}, 'Disposition'), seg('style', [['diagonal', 'En diagonale'], ['flat', 'À l\'horizontale'], ['tile', 'Répété']], 'Disposition'),
        h('label', {}, 'Taille'), seg('scale', [['s', 'Petit'], ['m', 'Moyen'], ['l', 'Grand']], 'Taille'),
        h('label', {}, 'Couleur'), seg('color', [['#c2362f', 'Rouge'], ['#2446c9', 'Bleu'], ['#555555', 'Gris']], 'Couleur'),
        h('label', {}, 'Intensité'), seg('opacity', [[0.12, 'Légère'], [0.2, 'Normale'], [0.35, 'Forte']], 'Intensité')),
      view),
    sel ? h('label', { class: 'check-row' }, only, `Seulement les ${fmtPages(sel)} sélectionnée${sel > 1 ? 's' : ''}`) : null,
    h('p', { class: 'help', style: { margin: 0 } }, 'Un logiciel spécialisé peut retirer un filigrane. Pour l\'incruster dans la page, enregistrez un « PDF aplati » (menu ⋮).'),
  ], foot: [
    now ? h('button', { class: 'btn outline danger', type: 'button', onclick: () => { removeWatermark(); m.close(); toast('Filigrane retiré.'); } }, 'Retirer') : null,
    h('span', { class: 'grow' }), h('button', { class: 'btn outline', type: 'button', onclick: () => m.close() }, 'Annuler'), go].filter(Boolean) });
  draw();
}
