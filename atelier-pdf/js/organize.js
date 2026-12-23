// Organiser les pages : grande vue en grille, menu de chaque page, déplacement et extraction en PDF
import { state, on, emit, h, $, svgIcon, ICONS, commit, toast, fmtPages, undo } from './core.js';
import { modal, promptDialog, pagePicker, summaryText, formatRange, isModalOpen } from './ui.js';
import { thumbFor, rotatePages, deletePages, duplicatePages, clearPageSelection, selectAllPages } from './pagesPanel.js';
import { scrollToPage } from './viewer.js';
import { downloadPdf } from './export.js';

const I = {
  extract: '<path d="M6 3h8l4 4v5"/><path d="M14 3v4h4"/><path d="M6 3v18h6"/><path d="M17 14v7M14 18l3 3 3-3"/>',
  first: '<path d="M5 4h14"/><path d="M12 20V9M7 13l5-5 5 5"/>', last: '<path d="M5 20h14"/><path d="M12 4v11M7 11l5 5 5-5"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>', next: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  move: '<path d="M4 7h16M4 12h7M4 17h16"/><path d="M15 12h5M17.5 9.5L20 12l-2.5 2.5"/>', view: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
};

/* ------------------------------------------------ déplacer */
/** Place ces pages ensemble, la première devenant la page n° « pos » (à partir de 1). */
export function movePages(ids, pos) {
  const group = state.pages.filter(p => ids.includes(p.id)), rest = state.pages.filter(p => !ids.includes(p.id));
  const at = Math.max(0, Math.min(rest.length, pos - 1)), next = [...rest.slice(0, at), ...group, ...rest.slice(at)];
  if (next.every((p, i) => p === state.pages[i])) return;
  state.pages = next;
  commit(); emit('pages-changed');
  toast(group.length > 1 ? `${fmtPages(group.length)} déplacées.` : `Page déplacée en position ${at + 1}.`, { action: { label: 'Annuler', fn: undo } });
}
export async function askMove(ids) {
  const max = state.pages.length - ids.length + 1;
  if (max < 2) return toast('Il n\'y a pas d\'autre page : rien à déplacer.');
  const v = await promptDialog({ title: ids.length > 1 ? `Déplacer ${fmtPages(ids.length)}` : 'Déplacer la page', label: `Nouvelle position, de 1 à ${max}`, type: 'number', ok: 'Déplacer' });
  if (v === null || v === '') return;
  const n = Math.round(+v);
  if (!(n >= 1 && n <= max)) return toast(`Indiquez un nombre de 1 à ${max}.`, { error: true });
  movePages(ids, n);
}

/* ------------------------------------------------ extraire */
/** Enregistre ces pages dans un nouveau PDF ; le document ouvert ne change pas. */
export function extractPages(ids) {
  const nums = state.pages.map((p, i) => ids.includes(p.id) ? i + 1 : 0).filter(Boolean), r = formatRange(nums);
  return downloadPdf(state.pages.filter(p => ids.includes(p.id)).map(p => p.id), nums.length === 1 ? `-page-${nums[0]}` : /^\d+(-|, )\d+$/.test(r) ? `-pages-${r.replace(', ', '-')}` : '-extrait');
}
export function openExtractDialog() {
  const cur = state.pages.findIndex(p => p.id === state.currentPage) + 1 || 1;
  const chosen = state.pages.map((p, i) => state.selectedPages.has(p.id) ? i + 1 : 0).filter(Boolean);
  const summary = h('span', { class: 'grow' });
  const go = h('button', { class: 'btn primary', onclick: () => { const ids = picker.get().map(n => state.pages[n - 1].id); m.close(); extractPages(ids); } }, 'Extraire en PDF');
  const picker = pagePicker({ thumbFor, initial: new Set(chosen.length ? chosen : [cur]), onChange: s => { summary.textContent = summaryText(s.size); go.disabled = !s.size; } });
  const m = modal({ title: 'Extraire des pages en PDF', width: 640, body: [
    h('p', { class: 'help', style: { margin: 0 } }, 'Les pages choisies sont enregistrées dans un nouveau PDF, avec vos modifications. Le document ouvert ne change pas.'), picker.el,
  ], foot: [summary, h('button', { class: 'btn outline', onclick: () => m.close() }, 'Annuler'), go] });
  m.el.querySelector('.pick.on')?.scrollIntoView({ block: 'nearest' });
}

/* ------------------------------------------------ menu d'une page */
const pageMenu = h('div', { class: 'menu page-menu', role: 'menu', hidden: true });
let menuAt = 0;
function openPageMenu({ id, x, y }) {
  const i = state.pages.findIndex(p => p.id === id), n = state.pages.length; if (i < 0) return;
  const item = (icon, label, fn, { off, danger } = {}) => h('button', { type: 'button', role: 'menuitem', class: danger ? 'danger' : '', disabled: !!off, onclick: () => { pageMenu.hidden = true; fn(); } }, svgIcon(icon), label);
  const group = (...b) => h('div', { class: 'menu-group' }, ...b);
  pageMenu.replaceChildren(h('div', { class: 'page-menu-title' }, `Page ${i + 1} sur ${n}`),
    group(item(I.extract, 'Extraire cette page en PDF', () => extractPages([id])), state.organizing ? item(I.view, 'Afficher cette page', () => { setOrganizing(false); scrollToPage(id, false); }) : ''),
    group(item(I.back, 'Avancer d\'une place', () => movePages([id], i), { off: i === 0 }), item(I.next, 'Reculer d\'une place', () => movePages([id], i + 2), { off: i === n - 1 }),
      item(I.first, 'Placer au début', () => movePages([id], 1), { off: i === 0 }), item(I.last, 'Placer à la fin', () => movePages([id], n), { off: i === n - 1 }),
      item(I.move, 'Déplacer vers…', () => askMove([id]), { off: n < 2 })),
    group(item(ICONS.copy, 'Dupliquer', () => duplicatePages([id])), item(ICONS.rotr, 'Pivoter à droite', () => rotatePages([id], 90)), item(ICONS.trash, 'Supprimer', () => deletePages([id]), { danger: true, off: n < 2 })));
  document.querySelectorAll('.menu').forEach(m => m.hidden = true);
  pageMenu.hidden = false; menuAt = Date.now();
  const w = pageMenu.offsetWidth, hh = pageMenu.offsetHeight;
  pageMenu.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
  pageMenu.style.top = Math.max(8, Math.min(y, innerHeight - hh - 8)) + 'px';
  pageMenu.querySelector('button:not(:disabled)').focus({ preventScroll: true });
}

/* ------------------------------------------------ grande vue */
export function setOrganizing(v) {
  v = !!v && state.pages.length > 0;
  if (!!state.organizing === v) return;
  state.organizing = v;
  document.body.classList.toggle('organizing', v);
  document.body.classList.remove('sidebar-open');
  if (!v) clearPageSelection();
  emit('organizing', v);
  if (v) $('#thumbs .is-current')?.scrollIntoView({ block: 'center' });
}
export function initOrganize() {
  document.body.append(pageMenu);
  $('#btnOrganize').onclick = () => setOrganizing(true);
  $('#btnOrganizeDone').onclick = () => setOrganizing(false);
  $('#btnSelectAll').onclick = selectAllPages;
  on('page-menu', openPageMenu);
  for (const e of ['doc-opened', 'doc-closed', 'doc-switched', 'tool']) on(e, () => setOrganizing(false));
  $('#thumbs').addEventListener('scroll', () => { if (Date.now() - menuAt > 300) pageMenu.hidden = true; }, { passive: true });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !pageMenu.hidden) { pageMenu.hidden = true; e.preventDefault(); e.stopPropagation(); return; }
    if (!state.organizing || isModalOpen()) return;
    const k = e.key.toLowerCase(), ids = [...state.selectedPages], stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'Escape') { stop(); ids.length ? clearPageSelection() : setOrganizing(false); }
    else if (e.key === 'Delete') { stop(); if (ids.length) deletePages(ids); }
    else if ((e.ctrlKey || e.metaKey) && k === 'a') { stop(); selectAllPages(); }
  }, true);
}
