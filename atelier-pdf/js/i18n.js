// Langue de l'interface. Le français est la langue d'origine, écrite directement dans le code ; pour l'anglais,
// un observateur remplace les textes affichés d'après le dictionnaire lang-en.js. Le contenu des documents n'est jamais touché.
const KEY = 'atelierpdf.lang';
export function langChoice() { try { const l = localStorage.getItem(KEY); return l === 'fr' || l === 'en' ? l : 'auto'; } catch { return 'auto'; } }
const deviceLang = () => (/^fr\b/i.test(navigator.language || 'fr') ? 'fr' : 'en');
export let LANG = langChoice() === 'auto' ? deviceLang() : langChoice();

let exact = null, patterns = [];
if (LANG === 'en') {
  try {
    const { default: dict } = await import('./lang-en.js');
    exact = new Map();
    for (const [fr, en] of Object.entries(dict)) {
      if (!/\{\d\}/.test(fr)) { exact.set(fr, en); continue; }
      const order = [], esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = fr.split(/(\{\d\})/).map(p => (/^\{\d\}$/.test(p) ? (order.push(p[1]), '(.*?)') : esc(p))).join('');
      patterns.push({ re: new RegExp('^' + re + '$', 's'), order, en, quoted: new Set([...fr.matchAll(/« \{(\d)\}/g)].map(m => m[1])), weight: fr.replace(/\{\d\}/g, '').length });
    }
    patterns.sort((a, b) => b.weight - a.weight); // la phrase la plus précise d'abord
  } catch (e) { console.warn('Traduction indisponible', e); LANG = 'fr'; }
}
/** Langue des dates et des nombres. */
export const LOCALE = LANG === 'fr' ? 'fr-FR' : /^en\b/i.test(navigator.language || '') ? navigator.language : 'en-GB';

const cache = new Map();
const units = s => s.replace(/(\d)(?:,(\d+))? (Ko|Mo)\b/g, (_m, a, b, u) => a + (b ? '.' + b : '') + (u === 'Ko' ? ' KB' : ' MB'));
function find(s, depth) {
  if (exact.has(s)) return exact.get(s);
  if (depth > 3) return null;
  for (const p of patterns) {
    const m = p.re.exec(s);
    if (!m) continue;
    const v = {};
    p.order.forEach((n, i) => { v[n] = p.quoted.has(n) ? m[i + 1] : inner(m[i + 1], depth + 1); }); // entre guillemets : un nom de fichier, laissé tel quel
    return p.en.replace(/\{(\d)\}/g, (_m, n) => v[n] ?? '');
  }
  if (s.includes(' · ')) return s.split(' · ').map(x => inner(x, depth + 1)).join(' · ');
  return null;
}
function inner(s, depth) {
  const t = s.replace(/\s+/g, ' ').trim();
  if (!t) return s;
  const r = find(t, depth);
  return r == null ? units(s) : /^\s*/.exec(s)[0] + units(r) + /\s*$/.exec(s)[0];
}
/** Texte de l'interface dans la langue choisie (inchangé en français, ou si aucune traduction n'existe). */
export function tr(s) {
  if (!exact || typeof s !== 'string' || !/\p{L}/u.test(s)) return s;
  let r = cache.get(s);
  if (r === undefined) { r = inner(s, 0); if (cache.size > 4000) cache.clear(); cache.set(s, r); }
  return r;
}

// contenu des documents et noms de fichiers
const KEEP = '.layer-objects, .layer-text, .textLayer, #docName b, .tab-name, .merge-name, [data-keep], textarea, script, style';
const ATTRS = ['title', 'aria-label', 'placeholder', 'alt'];
const done = new WeakMap(); // ce qui a déjà été écrit ici, pour ne pas traduire une traduction
function doText(n) {
  if (done.get(n) === n.data) return;
  const r = n.parentElement?.dataset.en || tr(n.data); // data-en : mot français à double sens (Annuler = Undo ou Cancel)
  if (r === n.data || n.parentElement?.closest(KEEP)) return;
  done.set(n, r); n.data = r;
}
function doAttrs(el) {
  for (const a of ATTRS) {
    const v = el.getAttribute(a); if (!v) continue;
    const d = done.get(el) || {}; if (d[a] === v) continue;
    const r = tr(v); if (r !== v) { d[a] = r; done.set(el, d); el.setAttribute(a, r); }
  }
}
function walk(root) {
  if (root.nodeType === 3) return doText(root);
  if (root.nodeType !== 1) return;
  doAttrs(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeType === 3 ? doText(n) : doAttrs(n);
}
export function initLang() {
  try { window.atelierDesktop?.setLang?.(LANG); } catch {}
  document.documentElement.lang = LANG;
  if (!exact) return;
  walk(document.body);
  new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(walk);
      else if (m.type === 'characterData') doText(m.target);
      else doAttrs(m.target);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
/** Boutons du menu : Auto, Français, English. */
export function initLangMenu(hasDocument, notify) {
  const show = () => { for (const b of document.querySelectorAll('[data-lang-set]')) b.setAttribute('aria-pressed', String(b.dataset.langSet === langChoice())); };
  for (const b of document.querySelectorAll('[data-lang-set]')) b.addEventListener('click', e => {
    e.stopPropagation();
    const l = b.dataset.langSet;
    try { l === 'auto' ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, l); } catch {}
    show();
    if ((l === 'auto' ? deviceLang() : l) === LANG) return;
    if (hasDocument()) notify(); else location.reload();
  });
  show();
}
