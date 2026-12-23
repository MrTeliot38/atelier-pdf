// Reprendre un travail interrompu : tant qu'un document a des modifications non enregistrées, une copie est
// gardée sur l'appareil (IndexedDB), jamais envoyée ailleurs. Elle est effacée dès que le document est enregistré
// ou fermé. Si l'application se ferme brutalement, on propose de reprendre au lancement suivant.
import { state, h, on, emit, toast, registerFontFamily, fmtPages } from './core.js';
import { modal, promptDialog } from './ui.js';
import { loadPdfSource } from './docs.js';
import { openDocs, openTab } from './tabs.js';
import { exportOcr, importOcr } from './textdetect.js';
import { vault } from './protect.js';
import { recentsEnabled } from './recents.js';

const desktop = window.atelierDesktop;
const SESSION = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const LOCK = 'atelier-recuperation-', LEFT = 'atelierpdf.recovery.left', KEEP_DAYS = 14;
const enabled = () => !!desktop || recentsEnabled();

/* ------------------------------------------------ stockage */
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('atelier-pdf-recuperation', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('docs', { keyPath: 'id' }); r.result.createObjectStore('files'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }).catch(e => { dbp = null; throw e; });
  return dbp;
}
async function tx(stores, mode, fn) {
  const t = (await db()).transaction(stores, mode);
  return new Promise((res, rej) => {
    let out; const r = fn(...stores.map(s => t.objectStore(s)));
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out); t.onerror = t.onabort = () => rej(t.error);
  });
}
const filesOf = id => IDBKeyRange.bound(id + '|', id + '|\uffff');
const drop = id => tx(['docs', 'files'], 'readwrite', (d, f) => { d.delete(id); f.delete(filesOf(id)); });

/* ------------------------------------------------ copie du travail en cours */
const written = new Map(); // onglet -> { mark, password, vault, files:Set }
const enc = new TextEncoder(), dec = new TextDecoder();

async function writeDoc(t) {
  const id = SESSION + '|' + t.id;
  let w = written.get(t.id);
  if (w && w.password !== t.password) { await drop(id); w = null; }
  const body = JSON.stringify({ pages: t.pages, formValues: t.formValues });
  const used = map => [...map.keys()].filter(k => body.includes(`"${k}"`));
  const sources = [...new Set(t.pages.map(p => p.src).filter(Boolean))].filter(s => state.sources.has(s));
  const assets = used(state.assets), fonts = used(state.fonts), ocr = exportOcr(t.pages);
  const mark = body + '|' + t.docName + '|' + ocr.map(([k, v]) => k + v.length).join();
  if (w?.mark === mark) return;
  if (!w) { w = { password: t.password || null, vault: t.password ? await vault(t.password) : null, files: new Set() }; written.set(t.id, w); }
  const seal = async bytes => (w.vault ? w.vault.lock(bytes) : bytes);
  const files = [];
  const add = async (key, get) => { if (!w.files.has(key)) files.push([key, await seal(get())]); };
  for (const s of sources) await add('s|' + s, () => state.sources.get(s).bytes);
  for (const a of assets) await add('a|' + a, () => enc.encode(JSON.stringify(state.assets.get(a))));
  const fontList = [];
  for (const f of fonts) {
    const e = state.fonts.get(f);
    fontList.push({ id: f, name: e.name, source: e.source, variants: Object.keys(e.variants) });
    for (const [k, b] of Object.entries(e.variants)) await add(`f|${f}|${k}`, () => (b instanceof Uint8Array ? b : new Uint8Array(b)));
  }
  const data = await seal(enc.encode(JSON.stringify({ pages: t.pages, formValues: t.formValues, ocr,
    sources: sources.map(s => ({ id: s, name: state.sources.get(s).name })), assets, fonts: fontList })));
  await tx(['docs', 'files'], 'readwrite', (d, f) => {
    for (const [k, v] of files) f.put(v, id + '|' + k);
    d.put({ id, session: SESSION, at: Date.now(), name: t.docName, count: t.pages.length, filePath: t.filePath || null, salt: w.vault?.salt || null, data });
  });
  files.forEach(([k]) => w.files.add(k));
  w.mark = mark;
}

let chain = Promise.resolve(), timer = 0, warned = false;
/** Met les copies à jour : écrit les documents modifiés, efface ceux qui sont enregistrés ou fermés. */
export function syncRecovery() {
  clearTimeout(timer); timer = 0;
  return chain = chain.then(async () => {
    const docs = enabled() ? openDocs().filter(t => t.dirty && t.pages.length) : [];
    for (const id of [...written.keys()]) if (!docs.some(t => t.id === id)) { written.delete(id); await drop(SESSION + '|' + id); }
    for (const t of docs) await writeDoc(t);
  }).catch(e => {
    console.warn('Récupération', e);
    if (!warned && /quota/i.test(e?.name + e?.message)) { warned = true; toast('Plus assez de place sur l\'appareil pour garder une copie de votre travail : pensez à enregistrer.', { error: true, duration: 9000 }); }
  });
}
const later = () => { if (!timer) timer = setTimeout(syncRecovery, 1200); };
/** La personne a choisi de quitter sans enregistrer : on ne garde rien. */
export const discardRecovery = () => { clearTimeout(timer); timer = -1; return chain = chain.then(async () => { for (const id of [...written.keys()]) await drop(SESSION + '|' + id); written.clear(); }).catch(() => {}); };

/* ------------------------------------------------ reprise */
async function restoreDoc(rec) {
  let open = async b => b, password = null;
  if (rec.salt) {
    for (let label = `« ${rec.name} » est protégé : saisissez son mot de passe pour reprendre votre travail.`; ; label = 'Mot de passe incorrect : essayez à nouveau.') {
      password = await promptDialog({ title: 'Document protégé', label, type: 'password', ok: 'Reprendre' });
      if (password == null) return false;
      const v = await vault(password, rec.salt);
      try { await v.unlock(rec.data); open = v.unlock; break; } catch { /* mauvais mot de passe */ }
    }
  }
  const o = JSON.parse(dec.decode(await open(rec.data)));
  const file = async k => { const b = await tx(['files'], 'readonly', f => f.get(rec.id + '|' + k)); if (!b) throw new Error('copie incomplète'); return open(b); };
  for (const f of o.fonts) {
    const variants = {}; for (const k of f.variants) variants[k] = await file(`f|${f.id}|${k}`);
    await registerFontFamily(f.name, variants, f.source);
  }
  for (const a of o.assets) state.assets.set(a, JSON.parse(dec.decode(await file('a|' + a))));
  for (const s of o.sources) if (!state.sources.has(s.id)) await loadPdfSource(await file('s|' + s.id), s.name, { keepId: s.id, quiet: true });
  importOcr(o.ocr);
  // application Windows : « Enregistrer » réécrira le fichier d'origine s'il fait partie des fichiers récents
  const filePath = rec.filePath && desktop?.recoverPath ? await desktop.recoverPath(rec.filePath) : null;
  openTab({ pages: o.pages, docName: rec.name, filePath, formValues: o.formValues, password }, { quiet: true });
  state.dirty = true; emit('history');
  return true;
}

function ago(at) {
  const m = Math.round((Date.now() - at) / 60e3);
  return m < 1 ? 'il y a moins d\'une minute' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`;
}

function offer(list) {
  const many = list.length > 1, boxes = new Map();
  const rows = list.map(r => {
    const cb = h('input', { type: 'checkbox', checked: true }); boxes.set(r, cb);
    return h('label', { class: 'check-row recover-row' }, cb, h('span', {}, h('b', {}, r.name || 'Document'), h('small', { class: 'help' }, `${fmtPages(r.count)} · ${ago(r.at)}`)));
  });
  const go = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
    m.close();
    const busy = toast('Reprise de votre travail…', { duration: 60000 });
    let n = 0;
    for (const r of list) if (boxes.get(r).checked) {
      try { if (await restoreDoc(r)) { n++; await syncRecovery(); await drop(r.id); } }
      catch (e) { console.error(e); toast(`« ${r.name} » n'a pas pu être repris.`, { error: true, duration: 8000 }); }
    }
    busy.remove();
    if (n) toast(n > 1 ? `${n} documents repris. Pensez à les enregistrer.` : 'Votre travail est repris. Pensez à l\'enregistrer.', { duration: 7000 });
  } }, 'Reprendre');
  const m = modal({ title: 'Reprendre votre travail ?', width: 500, body: [
    h('p', { style: { margin: 0 } }, many ? 'Atelier PDF s\'est fermé avant l\'enregistrement de ces documents :' : 'Atelier PDF s\'est fermé avant l\'enregistrement de ce document :'),
    h('div', { class: 'recover-list' }, ...rows),
    h('p', { class: 'help', style: { margin: 0 } }, 'Ces copies sont restées sur votre appareil. Elles sont effacées dès que vous enregistrez.'),
  ], foot: [
    h('button', { class: 'btn outline danger', type: 'button', onclick: async () => { m.close(); for (const r of list) await drop(r.id).catch(() => {}); toast('Copies effacées.'); } }, many ? 'Tout effacer' : 'Effacer'),
    h('span', { class: 'grow' }), h('button', { class: 'btn outline', type: 'button', onclick: () => m.close() }, 'Plus tard'), go] });
}

export async function initRecovery() {
  // tant que cette fenêtre vit, elle tient un verrou : une autre fenêtre ne prendra pas ses copies pour un travail perdu
  if (navigator.locks) await new Promise(r => navigator.locks.request(LOCK + SESSION, () => { r(); return new Promise(() => {}); }).catch(r));
  on('history', later); on('text-input', later); on('saved', later); on('doc-switched', later); on('doc-closed', later); on('protection', later); on('ocr-ready', later);
  document.addEventListener('visibilitychange', () => { if (document.hidden && timer > 0) syncRecovery(); }); // téléphone : l'application peut être arrêtée à tout moment
  if (desktop) desktop.onDiscard?.(() => discardRecovery());
  else if (!matchMedia('(pointer: coarse)').matches) {
    // ordinateur : le navigateur a demandé confirmation avant de fermer ; la copie n'a plus lieu d'être
    window.addEventListener('pagehide', e => { if (!e.persisted && written.size) try { localStorage.setItem(LEFT, JSON.stringify([...JSON.parse(localStorage.getItem(LEFT) || '[]'), SESSION].slice(-20))); } catch {} });
  }
  try {
    const held = navigator.locks ? new Set((await navigator.locks.query()).held.map(l => l.name)) : new Set();
    let left = []; try { left = JSON.parse(localStorage.getItem(LEFT) || '[]'); } catch {}
    const all = (await tx(['docs'], 'readonly', d => d.getAll())).filter(r => r.session !== SESSION && !held.has(LOCK + r.session));
    const old = r => left.includes(r.session) || Date.now() - r.at > KEEP_DAYS * 864e5;
    for (const r of all.filter(old)) await drop(r.id);
    try { localStorage.removeItem(LEFT); } catch {}
    const lost = all.filter(r => !old(r)).sort((a, b) => b.at - a.at);
    if (lost.length) offer(lost);
  } catch (e) { console.warn('Récupération', e); }
}
