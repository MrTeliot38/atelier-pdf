// Atelier PDF — point d'entrée : barre d'outils, fichiers, raccourcis, application installable
import { initLang, initLangMenu } from './i18n.js';
import { openProtectDialog, sealed } from './protect.js';
import { openOcrDialog } from './ocrlayer.js';
import { initRecovery, discardRecovery } from './recovery.js';
import { state, svgIcon, on, emit, h, $, $$, initFonts, undo, redo, canUndo, canRedo, findObject, toast, fmtPages } from './core.js';
import { initViewer, setZoom, fitWidth, scrollToPage, setViewMode, getViewMode } from './viewer.js';
import { initTools, setTool, removeObject, nudge, flushNudge, duplicateObject, armSignature, placeImage, placeSignatureInRect, select } from './tools.js';
import { initPagesPanel, insertBlankPage, insertionIndex, clearPageSelection } from './pagesPanel.js';
import { initOrganize, setOrganizing, openExtractDialog } from './organize.js';
import { initInspector } from './inspector.js';
import { openFiles, closeDocument, addImageAsset, imageToPage } from './docs.js';
import { closeTab, cycle, openMergeDialog, anyDirty, tabCount } from './tabs.js';
import { initPageImages } from './pageimages.js';
import { initCtxBar, touchUI } from './ctxbar.js';
import { openCompressDialog } from './compress.js';
import { initRecents, openRecentsDialog } from './recents.js';
import { initTheme } from './theme.js';
import { initUpdates, openUpdateDialog } from './updates.js';
import { initSelectLayer } from './selectlayer.js';
import { initSearch, openSearch, closeSearch, isSearchOpen, searchStep } from './search.js';
import { openSignatureDialog } from './signature.js';
import { downloadPdf, downloadFlattened, openImageDialog } from './export.js';
import { openPrintDialog } from './print.js';
import { savePdf, openShareDialog } from './share.js';
import { modal, confirmDialog, isModalOpen } from './ui.js';
import { commit } from './core.js';
import { openScanner, isScannerOpen } from './scanner.js';
import { isAndroidApp, isTouch, saveBlob, onSaveDone, openDownloads, printPdf, onIncomingFiles, initBackButton, defaultPdfStatus, openAppSettings, removeTestPdf } from './platform.js';

const VERSION = '1.16.1';
const desktop = window.atelierDesktop;
if (desktop) document.body.classList.add('is-desktop');
const isMobile = () => window.innerWidth < 860;

await initFonts();
initViewer();
initTools();
initPagesPanel(); initOrganize();
initInspector();
initPageImages();
initCtxBar();
initSearch();
initLang();
initLangMenu(() => tabCount() > 0, () => toast('La langue changera au prochain démarrage d\'Atelier PDF.', { duration: 6000 }));
initTheme();
initSelectLayer();
initUpdates();
setTool('select');

// premier lancement après une mise à jour
try {
  const prev = localStorage.getItem('atelierpdf.version');
  if (prev && prev !== VERSION) setTimeout(() => toast(`Atelier PDF a été mis à jour : version ${VERSION}.`, { duration: 6000 }), 800);
  localStorage.setItem('atelierpdf.version', VERSION);
} catch {}

/* ------------------------------------------------ ouverture */
const fileInput = $('#fileInput');
const askOpen = () => fileInput.click();
$('#btnOpen').onclick = askOpen;
$('#btnOpenWelcome').onclick = askOpen;

/* ------------------------------------------------ scanner */
const scanNew = (files) => openScanner({ mode: 'new', files, onEdit: file => handleFiles([file]) });
const scanAppend = () => openScanner({ mode: 'append', onAppend: file => openFiles([file], { mode: 'append', at: insertionIndex() }) });
$('#btnScanWelcome').onclick = () => scanNew();
// accueil : fusionner plusieurs PDF (le premier s'ouvre, les suivants s'ajoutent à la suite) ou en diviser un
$('#btnMergeWelcome').onclick = () => $('#mergeInput').click();
$('#mergeInput').onchange = async e => {
  const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
  if (files.length === 1) toast('Choisissez au moins deux PDF (Ctrl+clic pour en sélectionner plusieurs).');
  const busy = toast('Fusion…', { duration: 60000 });
  try {
    if (!await openFiles([files[0]])) return;
    for (const f of files.slice(1)) await openFiles([f], { mode: 'append', at: state.pages.length });
    if (files.length > 1) toast(`${files.length} PDF réunis : ${fmtPages(state.pages.length)}. Pensez à enregistrer.`, { duration: 7000 });
  } finally { busy.remove(); }
};
$('#btnSplitWelcome').onclick = () => $('#splitInput').click();
$('#splitInput').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  if (await openFiles([f])) (await import('./split.js')).openSplitDialog();
};
// sur téléphone et tablette, le scanner est mis en avant
if (isTouch) { $('.drop-hint').hidden = true; $('#btnScanWelcome').className = 'btn primary big'; $('#btnOpenWelcome').className = 'btn outline big'; $('#btnScanWelcome').after($('#btnOpenWelcome')); }
fileInput.onchange = () => { const f = [...fileInput.files]; fileInput.value = ''; if (f.length) handleFiles(f); };

const recentOpened = initRecents(f => handleFiles([f]));

/** Chaque PDF s'ouvre dans son propre onglet ; plusieurs images choisies ensemble forment un seul document. */
async function handleFiles(files) {
  const pdfs = files.filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  const others = files.filter(f => !pdfs.includes(f));
  const groups = [...pdfs.map(f => [f]), ...(others.length ? [others] : [])];
  const busy = toast('Ouverture…', { duration: 60000 });
  const quiet = groups.length > 1;
  let opened = 0;
  try {
    for (const g of groups) if (await openFiles(g, { quiet })) {
      opened++;
      if (g.length === 1 && pdfs.includes(g[0])) recentOpened(g[0]).catch(() => {});
    }
  } finally { busy.remove(); }
  if (quiet && opened > 1) toast(`${opened} documents ouverts, chacun dans son onglet.`, { duration: 9000, action: { label: 'Les fusionner', fn: openMergeDialog } });
}

on('doc-opened', () => {
  document.body.classList.remove('is-empty');
  updateDocName();
  setTool('select');
  if (isMobile()) document.body.classList.remove('sidebar-open');
});
on('doc-closed', () => { document.body.classList.add('is-empty'); updateDocName(); });
on('pages-changed', updateDocName);
on('saved', updateDocName);
on('doc-switched', updateDocName);
on('protection', updateDocName);
var MENU_LOCK = '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>';
function updateDocName() {
  const el = $('#docName');
  el.replaceChildren(state.password ? h('span', { class: 'doc-lock', title: 'Protégé par un mot de passe à l\'enregistrement' }, svgIcon(MENU_LOCK)) : '', h('b', {}, state.docName || ''), state.pages.length ? '  ' + fmtPages(state.pages.length) : '');
  el.title = state.docName;
  document.title = state.docName ? state.docName + ' — Atelier PDF' : 'Atelier PDF';
}

// glisser-déposer n'importe où
let dragDepth = 0;
window.addEventListener('dragenter', e => { if (![...e.dataTransfer.types].includes('Files')) return; dragDepth++; $('#dropOverlay').hidden = false; $('#dropzone').classList.add('drag'); });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#dropOverlay').hidden = true; $('#dropzone').classList.remove('drag'); } });
window.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
window.addEventListener('drop', e => {
  if (!e.dataTransfer.files.length) return;
  e.preventDefault(); dragDepth = 0; $('#dropOverlay').hidden = true; $('#dropzone').classList.remove('drag');
  handleFiles([...e.dataTransfer.files]);
});

// fichiers partagés vers l'application installée (Windows/Chrome : « Ouvrir avec »)
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async params => {
    if (!params.files?.length) return;
    const files = await Promise.all(params.files.map(f => f.getFile()));
    handleFiles(files);
  });
}

/* ------------------------------------------------ ajout de pages */
const addMenu = $('#addMenu');
$('#btnAddPages').onclick = e => { e.stopPropagation(); toggleMenu(addMenu); };
addMenu.addEventListener('click', e => {
  const b = e.target.closest('[data-add]'); if (!b) return;
  addMenu.hidden = true;
  if (b.dataset.add === 'blank') insertBlankPage();
  if (b.dataset.add === 'pdf') $('#pdfInsertInput').click();
  if (b.dataset.add === 'image') { imageMode = 'page'; $('#imageInput').click(); }
  if (b.dataset.add === 'scan') scanAppend();
});
$('#pdfInsertInput').onchange = async e => {
  const f = [...e.target.files]; e.target.value = ''; if (!f.length) return;
  await openFiles(f, { mode: 'append', at: insertionIndex() });
};
let imageMode = 'object';
$('#imageInput').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    if (imageMode === 'page') {
      const p = await imageToPage(f);
      state.pages.splice(insertionIndex(), 0, p); commit(); emit('pages-changed'); setTimeout(() => scrollToPage(p.id), 60);
    } else {
      const a = await addImageAsset(f); placeImage(a.id);
    }
  } catch (err) { toast('Cette image n\'a pas pu être lue.', { error: true }); }
  imageMode = 'object';
};

/* ------------------------------------------------ outils */
$('#toolstrip').addEventListener('click', e => {
  const b = e.target.closest('[data-tool]'); if (!b) return;
  const t = b.dataset.tool;
  if (t === 'image') { imageMode = 'object'; $('#imageInput').click(); return; }
  // écran tactile : toucher à nouveau l'outil actif le referme (retour à la navigation)
  if (t === state.tool && t !== 'select' && touchUI()) { select(null); setTool('select'); return; }
  setTool(t);
  if (t === 'sign') startSigning();
});
on('tool', t => $$('#toolstrip [data-tool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === t)));
on('open-signature', () => startSigning());
on('sign-field', async ({ pageId, rect }) => {
  const asset = await openSignatureDialog();
  if (asset) placeSignatureInRect(pageId, rect, asset);
});
async function startSigning() {
  const asset = await openSignatureDialog();
  if (asset) armSignature(asset);
  else if (!state.pendingSignature) setTool('select');
}

/* ------------------------------------------------ barre du haut */
// une série de déplacements au clavier en attente d'enregistrement est validée avant d'annuler
const flushPending = () => flushNudge();
$('#btnUndo').onclick = () => { flushPending(); undo(); };
$('#btnRedo').onclick = redo;
on('history', () => { $('#btnUndo').disabled = !canUndo(); $('#btnRedo').disabled = !canRedo(); });
$('#btnZoomIn').onclick = () => setZoom(state.zoom * 1.2);
$('#btnZoomOut').onclick = () => setZoom(state.zoom / 1.2);
$('#btnZoomFit').onclick = () => fitWidth();
on('zoom', () => $('#btnZoomFit').textContent = Math.round(state.zoom * 100) + ' %');
// affichage : une page ou deux pages côte à côte
const viewMenu = $('#viewMenu');
const syncViewMenu = () => viewMenu.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-checked', b.dataset.view === getViewMode()));
$('#btnView').onclick = e => { e.stopPropagation(); syncViewMenu(); toggleMenu(viewMenu); };
viewMenu.addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (!b) return; viewMenu.hidden = true; setViewMode(b.dataset.view); });
on('view-mode', v => $('#btnView').classList.toggle('is-on', v !== 'single'));
$('#btnView').classList.toggle('is-on', getViewMode() !== 'single');
$('#btnDownload').onclick = () => desktop ? savePdf() : downloadPdf();
$('#btnShare').onclick = openShareDialog;
$('#btnSearch').onclick = () => isSearchOpen() ? closeSearch() : openSearch();
$('#btnPrint').onclick = openPrintDialog;
$('#btnImages').onclick = openImageDialog;
// liste des pages : sur grand écran, repliée en une fine bande (choix mémorisé) ; sur téléphone, volet par-dessus
const FOLD_KEY = 'atelierpdf.sidebarFolded';
let folded = (() => { try { return localStorage.getItem(FOLD_KEY) === '1'; } catch { return false; } })();
function syncSidebar() {
  document.body.classList.toggle('sidebar-hidden', folded && !isMobile() && !state.organizing);
  $('#btnToggleSidebar').setAttribute('aria-pressed', isMobile() ? document.body.classList.contains('sidebar-open') : !folded);
}
function setFolded(v) {
  folded = v; try { localStorage.setItem(FOLD_KEY, v ? '1' : '0'); } catch {}
  syncSidebar();
}
$('#btnToggleSidebar').onclick = () => {
  if (isMobile()) { document.body.classList.toggle('sidebar-open'); syncSidebar(); }
  else setFolded(!folded);
};
$('#btnFoldSidebar').onclick = () => { if (isMobile()) { document.body.classList.remove('sidebar-open'); syncSidebar(); } else setFolded(true); };
$('#btnUnfoldSidebar').onclick = () => setFolded(false);
window.addEventListener('resize', syncSidebar);
on('organizing', syncSidebar);
on('pages-changed', () => { $('#railCount').textContent = fmtPages(state.pages.length); });
on('doc-opened', () => { $('#railCount').textContent = fmtPages(state.pages.length); });
syncSidebar();
$('#thumbs').addEventListener('click', () => { if (isMobile() && !state.organizing) document.body.classList.remove('sidebar-open'); });
const updateIndicator = () => {
  const i = state.pages.findIndex(p => p.id === state.currentPage);
  $('#pageIndicator').textContent = i >= 0 ? `Page ${i + 1} sur ${state.pages.length}` : '';
};
on('current-page', updateIndicator);
on('pages-changed', updateIndicator);

const mainMenu = $('#mainMenu');
// icônes du menu, et groupes vides masqués à l'ouverture
const MENU_ICONS = {
  scan: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M4 12h16"/>',
  recents: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  merge: '<path d="M7 4v5a5 5 0 0 0 5 5v6M17 4v5a5 5 0 0 1-5 5"/>',
  split: '<path d="M12 20v-6a5 5 0 0 0-5-5V4M12 14a5 5 0 0 1 5-5V4"/>',
  organize: '<rect x="3" y="3" width="7" height="8" rx="1"/><rect x="14" y="3" width="7" height="8" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 17.5h7M18 14.5l3 3-3 3"/>',
  extract: '<path d="M6 3h8l4 4v5"/><path d="M14 3v4h4"/><path d="M6 3v18h6"/><path d="M17 14v7M14 18l3 3 3-3"/>',
  numbers: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M10 17h4M12 17v-5l-1.5 1"/>',
  watermark: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 16l8-8M8 11l3-3M13 16l3-3"/>',
  protect: MENU_LOCK,
  ocr: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M8 9h8M8 12h8M8 15h5"/>',
  newwin: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18"/>',
  print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  images: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  compress: '<path d="M12 3v6M9 6l3 3 3-3M12 21v-6M9 18l3-3 3 3"/><path d="M4 12h16"/>',
  flat: '<path d="M4 8l8-4 8 4-8 4z"/><path d="M4 13l8 4 8-4"/>',
  saveas: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',
  'saveas-android': '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9.5 13.5L12 16l2.5-2.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  default: '<path d="M6 3h8l4 4v14H6z"/><path d="M9.5 13.5l2 2 3.5-4"/>',
  install: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 19h16"/>',
  updates: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7"/><path d="M12 16.8v.2"/>',
  about: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.2"/>',
};
for (const b of mainMenu.querySelectorAll('button[data-act]')) { const d = MENU_ICONS[b.dataset.act]; if (d) b.prepend(svgIcon(d)); }
const tidyMenu = () => { for (const g of mainMenu.querySelectorAll('.menu-group')) { g.hidden = false; g.hidden = ![...g.children].some(c => c.offsetParent !== null); } };
$('#btnMenu').onclick = e => { e.stopPropagation(); toggleMenu(mainMenu); if (!mainMenu.hidden) tidyMenu(); };
mainMenu.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  mainMenu.hidden = true;
  const act = b.dataset.act;
  if (act === 'install') installApp();
  if (act === 'scan') scanNew();
  if (act === 'print') openPrintDialog();
  if (act === 'images') openImageDialog();
  if (act === 'flat') downloadFlattened();
  if (act === 'compress') openCompressDialog();
  if (act === 'recents') openRecentsDialog();
  if (act === 'updates') openUpdateDialog();
  if (act === 'saveas-android') window.__atelierSaveAs?.();
  if (act === 'saveas') savePdf(true);
  if (act === 'newwin') desktop?.newWindow();
  if (act === 'default') defaultReaderDialog();
  if (act === 'close') closeTab();
  if (act === 'merge') openMergeDialog();
  if (act === 'split') (await import('./split.js')).openSplitDialog();
  if (act === 'organize') setOrganizing(true);
  if (act === 'extract') openExtractDialog();
  if (act === 'watermark') (await import('./watermark.js')).openWatermarkDialog();
  if (act === 'protect') openProtectDialog();
  if (act === 'ocr') openOcrDialog();
  if (act === 'numbers') (await import('./numbering.js')).openNumberingDialog();
  if (act === 'help') showHelp();
  if (act === 'about') showAbout();
});
function toggleMenu(m) {
  const open = m.hidden;
  $$('.menu').forEach(x => x.hidden = true);
  m.hidden = !open;
  if (open) m.querySelector('button:not([hidden])')?.focus();
}
document.addEventListener('pointerdown', e => { if (!e.target.closest('.menu, #btnMenu, #btnAddPages, #btnView')) $$('.menu').forEach(x => x.hidden = true); });

/* ------------------------------------------------ raccourcis */
const TOOL_KEYS = { v: 'select', e: 'edit', f: 'fill', t: 'fill', s: 'sign', c: 'fill', m: 'mask', h: 'highlight', a: 'annot', r: 'redact' };
document.addEventListener('keydown', e => {
  if (isModalOpen()) return;
  const inField = e.target.closest?.('input, textarea, select, [contenteditable]');
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'o') { e.preventDefault(); return askOpen(); }
  if (!state.pages.length) return;
  if (mod && k === 's') { e.preventDefault(); return desktop ? savePdf(e.shiftKey) : downloadPdf(); }
  if (mod && k === 'p') { e.preventDefault(); return openPrintDialog(); }
  if (e.key === 'F3' && isSearchOpen()) { e.preventDefault(); return searchStep(e.shiftKey ? -1 : 1); }
  if ((mod && k === 'f') || e.key === 'F3') { e.preventDefault(); return openSearch(); }
  if (mod && k === 'h') { e.preventDefault(); return openSearch(true); }
  if (e.key === 'Enter' && !inField && !mod && isSearchOpen() && !state.selected) { e.preventDefault(); return searchStep(e.shiftKey ? -1 : 1); }
  if (mod && k === 'w') { e.preventDefault(); return closeTab(); }
  if (mod && e.key === 'Tab') { e.preventDefault(); return cycle(e.shiftKey ? -1 : 1); }
  if (mod && e.key === 'PageDown') { e.preventDefault(); return cycle(1); }
  if (mod && e.key === 'PageUp') { e.preventDefault(); return cycle(-1); }
  if (mod && (k === '=' || k === '+')) { e.preventDefault(); return setZoom(state.zoom * 1.2); }
  if (mod && k === '-') { e.preventDefault(); return setZoom(state.zoom / 1.2); }
  if (mod && k === '0') { e.preventDefault(); return fitWidth(); }
  // curseur dans une case du panneau de droite (taille, police…) : Ctrl+Z annule l'action du document
  if (inField && mod && (k === 'z' || k === 'y') && e.target.closest('#inspector, #toolstrip, .topbar')) {
    e.preventDefault(); e.target.blur();
    return (k === 'y' || e.shiftKey) ? redo() : undo();
  }
  if (inField) return;
  if (mod && k === 'z') { e.preventDefault(); flushPending(); return e.shiftKey ? redo() : undo(); }
  if (mod && k === 'y') { e.preventDefault(); flushPending(); return redo(); }
  if (mod && k === 'd' && state.selected) { e.preventDefault(); return duplicateObject(state.selected); }
  if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected) { e.preventDefault(); return removeObject(state.selected); }
  if (e.key === 'Delete' && !state.selected && !state.selectedPages.size) {
    return toast('Aucun élément sélectionné : cliquez d\'abord sur l\'élément à supprimer (outil Sélection).');
  }
  if (e.key === 'Escape') {
    if (isSearchOpen()) return closeSearch();
    if (state.pendingSignature) { state.pendingSignature = null; return setTool('select'); }
    if (state.selected) return select(null);
    if (state.selectedPages.size) return clearPageSelection();
    if (state.tool !== 'select') return setTool('select');
  }
  if (state.selected && e.key.startsWith('Arrow')) {
    e.preventDefault();
    const s = e.shiftKey ? 10 : 1;
    return nudge(e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0, e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0);
  }
  if (!mod && !e.altKey && TOOL_KEYS[k]) { setTool(TOOL_KEYS[k]); if (TOOL_KEYS[k] === 'sign') startSigning(); }
});

if (desktop) {
  // application Windows : la fenêtre demande confirmation elle-même avant de se fermer
  const syncDirty = () => desktop.setDirty(anyDirty());
  on('history', syncDirty); on('doc-switched', syncDirty); on('saved', syncDirty);
  on('doc-closed', () => desktop.setDirty(false));
  on('doc-opened', () => desktop.setHasDoc(true));
  on('doc-closed', () => desktop.setHasDoc(false));
  desktop.onOpenFile(f => {
    const file = new File([f.data], f.name, { type: /\.pdf$/i.test(f.name) ? 'application/pdf' : '' });
    file.__path = f.path;
    handleFiles([file]);
  });
  // libellés propres à l'application
  $('#btnDownload .lbl').textContent = 'Enregistrer';
  $('#btnDownload').title = 'Enregistrer le PDF (Ctrl+S)';
  $('[data-act="flat"]').textContent = 'Enregistrer un PDF aplati (sans texte caché)…';
  for (const el of $$('.desktop-only')) el.hidden = false;
  refreshDefaultStatus();
  window.addEventListener('focus', refreshDefaultStatus);
} else if (!isAndroidApp) {
  window.addEventListener('beforeunload', e => { if (anyDirty()) { e.preventDefault(); e.returnValue = ''; } });
}

/* ------------------------------------------------ application Android */
if (isAndroidApp) {
  window.__atelierSave = async (blob, name) => {
    try { return await saveBlob(blob, name); }
    catch (e) { console.error(e); toast('L\'enregistrement n\'a pas abouti : ' + (e.message || e), { error: true, duration: 9000 }); return false; }
  };
  // un seul message après enregistrement, avec l'endroit où se trouve le fichier
  window.addEventListener('atelier-saved', e => {
    const d = e.detail || {};
    if (d.fallback) toast(`Cet emplacement a refusé l'enregistrement : « ${d.name} » est dans Téléchargements.`, { duration: 12000, action: { label: 'Ouvrir le dossier', fn: openDownloads } });
    else if (d.inDownloads) toast(`Enregistré dans Téléchargements : « ${d.name} »`, { duration: 9000, action: { label: 'Ouvrir le dossier', fn: openDownloads } });
    else toast('Enregistré.');
  });
  window.__atelierSaveAs = async () => {
    const t = toast('Préparation du PDF…', { duration: 60000 });
    try {
      const { buildPdf, fileName } = await import('./export.js');
      const bytes = await sealed(await buildPdf(null)); t.remove();
      if (await saveBlob(new Blob([bytes], { type: 'application/pdf' }), fileName('-modifié'), { choose: true })) { state.dirty = false; emit('saved'); }
    } catch (e) { console.error(e); t.remove(); toast('L\'enregistrement n\'a pas abouti : ' + (e.message || e), { error: true, duration: 9000 }); }
  };
  for (const el of document.querySelectorAll('[data-act="saveas-android"]')) el.hidden = false;
  onSaveDone(r => r?.saved ? toast('PDF enregistré.') : toast('L\'enregistrement n\'a pas abouti' + (r?.error ? ' : ' + r.error : '.'), { error: true }));
  window.__atelierPrint = (bytes, name) => printPdf(bytes, name).catch(e => toast('Impression impossible : ' + (e.message || e), { error: true }));
  $('#btnDownload .lbl').textContent = 'Enregistrer';
  $('#btnDownload').title = 'Enregistrer le PDF sur le téléphone';
  $('[data-act="flat"]').textContent = 'Enregistrer un PDF aplati (sans texte caché)…';
  $('.drop-hint').hidden = true;
  // PDF ouverts depuis une autre application ; photos partagées vers Atelier PDF → scanner
  let incoming = null;
  onIncomingFiles(async files => {
    const pdfs = files.filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    const imgs = files.filter(f => !pdfs.includes(f));
    if (pdfs.length) handleFiles(pdfs);
    if (imgs.length && !isScannerOpen()) scanNew(imgs);
  }, {
    loading: on => { if (on) incoming ||= toast('Réception du fichier…', { duration: 120000 }); else { incoming?.remove(); incoming = null; } },
    failed: () => toast('Le fichier reçu n\'a pas pu être lu (fichier inaccessible, trop lourd ou d\'un autre type).', { error: true, duration: 8000 }),
  });
  // lecteur PDF par défaut : menu ⋮ et rappel sur l'écran d'accueil
  $('[data-act="default"]').hidden = false;
  refreshDefaultStatus();
  // PDF d'essai laissé dans Téléchargements par les anciennes versions : on le retire
  try { if (localStorage.getItem('atelierpdf.testpdf')) { removeTestPdf(); localStorage.removeItem('atelierpdf.testpdf'); } } catch {}
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshDefaultStatus(); });
  window.addEventListener('focus', refreshDefaultStatus); // fenêtre « Ouvrir avec » d'Android refermée
  // bouton Retour : fermer ce qui est ouvert, puis demander avant de quitter avec des modifications
  initBackButton(async () => {
    if (isModalOpen()) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; }
    if (isSearchOpen()) { closeSearch(); return true; }
    const openMenu = $$('.menu').find(m => !m.hidden);
    if (openMenu) { openMenu.hidden = true; return true; }
    if (state.organizing) { setOrganizing(false); return true; }
    if (document.body.classList.contains('sidebar-open')) { document.body.classList.remove('sidebar-open'); return true; }
    if (state.editing || state.selected) { select(null); return true; }
    if (state.tool !== 'select') { setTool('select'); return true; }
    if (anyDirty()) {
      if (!await confirmDialog({ title: 'Quitter Atelier PDF ?', text: 'Des modifications n\'ont pas été enregistrées.', ok: 'Quitter sans enregistrer', danger: true })) return true;
      await discardRecovery();
    }
    return false;
  });
}

/* ------------------------------------------------ lecteur PDF par défaut (Windows) */
var isDefaultReader = false, defaultInfo = null, defaultDialogRefresh = null;
async function refreshDefaultStatus() {
  if (isAndroidApp) {
    defaultInfo = await defaultPdfStatus();
    isDefaultReader = !!defaultInfo.isDefault;
    $('[data-act="default"]').textContent = isDefaultReader ? '✓ Lecteur PDF par défaut' : 'Lecteur PDF par défaut…';
    $('#defaultHint').hidden = isDefaultReader;
    defaultDialogRefresh?.();
    return defaultInfo;
  }
  if (!desktop) return;
  try { const st = await desktop.defaultStatus(); isDefaultReader = !!(st.supported && st.isDefault); if (!st.supported) return; }
  catch { return; }
  const item = $('[data-act="default"]');
  item.textContent = isDefaultReader ? '✓ Lecteur PDF par défaut' : 'Définir comme lecteur PDF par défaut…';
  $('#defaultHint').hidden = isDefaultReader;
}
document.querySelector('[data-act-default]')?.addEventListener('click', () => defaultReaderDialog());
/** Android : on ouvre la page « Ouvrir par défaut » de l'application qui garde les PDF, puis la personne choisit Atelier PDF. */
function androidDefaultDialog() {
  const body = h('div', { class: 'prose' });
  const foot = h('div', { class: 'row', style: { justifyContent: 'flex-end', width: '100%', gap: '8px', flexWrap: 'wrap' } });
  const openSettings = async st => {
    try {
      const r = await openAppSettings(st.package, true);
      if (r?.page !== 'openByDefault') toast('Touchez « Ouvrir par défaut » (ou « Définir par défaut »), puis « Effacer les préférences par défaut ».', { duration: 10000 });
    } catch { toast('Ouvrez Paramètres › Applications › ' + (st.label || 'l\'application qui ouvre vos PDF') + ' › Ouvrir par défaut.', { duration: 10000 }); }
  };
  const draw = () => {
    const st = defaultInfo || {};
    foot.replaceChildren();
    if (st.isDefault) {
      body.replaceChildren(h('p', {}, h('b', {}, '✓ Atelier PDF ouvre déjà vos PDF.')),
        h('p', { class: 'help' }, 'Depuis Fichiers, Gmail, WhatsApp… un PDF touché s\'ouvre directement ici.'));
      foot.append(h('button', { class: 'btn primary', onclick: () => m.close() }, 'Fermer'));
    } else if (st.hasOther) {
      const name = st.label || 'une autre application';
      body.replaceChildren(
        h('p', {}, 'Vos PDF s\'ouvrent actuellement avec ', h('b', {}, name), '. Android ne laisse pas Atelier PDF prendre sa place tout seul :'),
        h('ol', {},
          h('li', {}, 'Touchez ', h('b', {}, 'Ouvrir les réglages'), ' : la page « Ouvrir par défaut » de ', h('b', {}, name), ' s\'affiche.'),
          h('li', {}, 'Touchez ', h('b', {}, 'Effacer les préférences par défaut'), ' (ou « Effacer les valeurs par défaut »).'),
          h('li', {}, 'Revenez ici, puis ouvrez un PDF : choisissez ', h('b', {}, 'Atelier PDF'), ', puis ', h('b', {}, 'Toujours'), '.')));
      foot.append(h('button', { class: 'btn outline', onclick: () => m.close() }, 'Plus tard'),
        h('button', { class: 'btn primary', onclick: () => openSettings(st) }, 'Ouvrir les réglages'));
    } else {
      body.replaceChildren(
        h('p', {}, 'Aucune application n\'est choisie pour ouvrir vos PDF. La prochaine fois que vous touchez un PDF (dans Fichiers, Gmail, WhatsApp…) :'),
        h('ol', {}, h('li', {}, 'dans la liste, touchez ', h('b', {}, 'Atelier PDF'), ' ;'), h('li', {}, 'puis touchez ', h('b', {}, 'Toujours'), '.')),
        h('p', { class: 'help' }, 'Si « Toujours » n\'apparaît pas ou reste grisé, Android le bloque sur ce téléphone (applications clonées, « Dual Messenger » ou profil professionnel) : choisissez alors Atelier PDF « Une seule fois » à chaque ouverture.'));
      foot.append(h('button', { class: 'btn outline', onclick: () => { openDownloads(); m.close(); } }, 'Ouvrir Téléchargements'),
        h('button', { class: 'btn primary', onclick: () => m.close() }, 'Compris'));
    }
  };
  const m = modal({ title: 'Lecteur PDF par défaut', width: 520, body, foot: [foot], onClose: () => { defaultDialogRefresh = null; } });
  defaultDialogRefresh = draw;
  draw();
  refreshDefaultStatus();
}
function defaultReaderDialog() {
  if (isAndroidApp) return androidDefaultDialog();
  const m = modal({ title: 'Lecteur PDF par défaut', width: 520, body: h('div', { class: 'prose' },
    h('p', {}, isDefaultReader ? 'Atelier PDF ouvre déjà vos PDF par défaut.' : 'Windows ne permet pas à un logiciel de se choisir lui-même : le réglage se fait dans Windows, en un clic.'),
    h('p', {}, h('b', {}, 'Dans la fenêtre qui va s\'ouvrir : '), 'cliquez sur « Définir par défaut » en haut (Windows 11), ou sur la ligne « .pdf » puis choisissez Atelier PDF.'),
    h('p', { class: 'help' }, 'Autre méthode : clic droit sur un PDF › Ouvrir avec › Choisir une autre application › Atelier PDF › Toujours.')),
    foot: [h('button', { class: 'btn outline', onclick: () => m.close() }, 'Fermer'),
      h('button', { class: 'btn primary', onclick: () => { desktop.openDefaultSettings(); m.close(); } }, 'Ouvrir les réglages de Windows')] });
}

/* ------------------------------------------------ aide */
function showHelp() {
  const keys = [
    ['Ctrl + O', 'Ouvrir un PDF ou une image'], ['Ctrl + S', desktop ? 'Enregistrer (Ctrl + Maj + S : enregistrer sous)' : 'Télécharger le PDF modifié'], ['Ctrl + P', 'Choisir les pages et imprimer'],
    ['Ctrl + Z / Ctrl + Y', 'Annuler / rétablir'], ['Ctrl + F', 'Rechercher dans le document (Entrée : résultat suivant)'], ['Ctrl + H', 'Rechercher et remplacer'], ['Ctrl + Tab', 'Onglet suivant (Ctrl + W : fermer l\'onglet)'], ['Suppr', 'Effacer l\'élément sélectionné'], ['Flèches', 'Déplacer l\'élément (Maj : plus vite)'],
    ['Ctrl + D', 'Dupliquer l\'élément'], ['Ctrl + molette', 'Zoomer'], ['Échap', 'Désélectionner'],
    ['V E F S M R H A', 'Sélection, Modifier le document, Remplir, Signer, Masquer, Caviarder, Surligner, Annoter'],
  ];
  modal({ title: 'Aide', width: 600, body: [
    h('div', { class: 'prose' },
      h('p', {}, h('b', {}, 'Corriger un texte : '), 'choisissez « Modifier le document », puis cliquez sur le paragraphe (ou sur une image pour la déplacer). Pour un scan ou une photo, cliquez sur « Lire le texte de cette page ».'),
      h('p', {}, h('b', {}, 'Remplir un formulaire : '), 'choisissez « Remplir ». Les champs du PDF, les lignes à compléter et les cases à cocher sont repérés en bleu : cliquez pour écrire ou cocher, Entrée ou Tab passe à la ligne suivante. Un clic ailleurs écrit à cet endroit.'),
      h('p', {}, h('b', {}, 'Cacher une information : '), '« Caviarder » pose un bandeau noir et supprime vraiment le texte dessous à l\'enregistrement (la page devient une image). « Masquer » ne fait que recouvrir.'),
      h('p', {}, h('b', {}, 'Annoter : '), 'flèches, cercles, traits, notes et tampons (« Lu et approuvé », « Urgent », « Reçu le… »).'),
      h('p', {}, h('b', {}, 'Pages : '), '« Organiser » affiche toutes les pages en grand : glissez-les pour changer l\'ordre, touchez-les pour agir sur plusieurs à la fois. Le bouton ⋮ d\'une page permet de l\'extraire en PDF, de la déplacer, de la pivoter ou de la supprimer.'),
      h('p', {}, h('b', {}, 'Plusieurs fichiers : '), 'menu ⋮ › Fusionner des PDF, Diviser le PDF (toutes les N pages, ou « 1-3, 4-6, 9 » pour trois fichiers d\'un coup), Numéroter les pages.'),
      h('p', {}, h('b', {}, 'Protéger et marquer : '), 'menu ⋮ › Protéger par un mot de passe (le PDF est chiffré), Filigrane (« COPIE », « CONFIDENTIEL »…).'),
      h('p', {}, h('b', {}, 'Scans : '), 'menu ⋮ › Rendre les scans cherchables ajoute le texte lu, invisible, au PDF : on peut ensuite le rechercher et le copier partout.'),
      h('p', {}, h('b', {}, 'Affichage : '), 'le bouton à deux pages, à côté du zoom, montre deux pages côte à côte (ou en livret, couverture seule) sur un grand écran.')),
    h('dl', { class: 'kbd-list' }, ...keys.flatMap(([a, b]) => [h('dt', {}, h('kbd', {}, a)), h('dd', {}, b)])),
  ] });
}
function showAbout() {
  modal({ title: 'À propos d\'Atelier PDF', width: 520, body: h('div', { class: 'prose' },
    h('p', {}, 'Outil libre et gratuit pour retoucher, remplir, signer et réorganiser des PDF.'),
    h('p', {}, 'Tout se passe dans votre navigateur : vos documents ne sont jamais envoyés sur un serveur. Une fois installé, l\'outil fonctionne aussi sans connexion.'),
    h('p', { class: 'help' }, `Version ${VERSION}${desktop ? ' pour Windows' : isAndroidApp ? ' pour Android' : ''}. Construit avec pdf.js et Tesseract.js (Apache 2.0), pdf-lib, JSZip et SortableJS (MIT), police Atkinson Hyperlegible (OFL).`)) });
}

/* ------------------------------------------------ application installable */
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; mainMenu.querySelector('[data-act="install"]').hidden = false; });
async function installApp() {
  if (!installEvt) return;
  installEvt.prompt();
  await installEvt.userChoice; installEvt = null;
  mainMenu.querySelector('[data-act="install"]').hidden = true;
}
if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !isAndroidApp) {
  navigator.serviceWorker.register('sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller)
          toast('Une nouvelle version est disponible.', { action: { label: 'Recharger', fn: () => location.reload() }, duration: 12000 });
      });
    });
  }).catch(err => console.warn('Service worker', err));
  // Prévenir une fois quand tout est téléchargé : on peut alors couper le réseau.
  // (Sur iPad/iPhone, l'icône de l'écran d'accueil a sa propre mémoire : le message y apparaît à son tour.)
  navigator.serviceWorker.ready.then(async () => {
    try {
      if (localStorage.getItem('atelier-offline-ready')) return;
      if (!(await caches.match('index.html'))) return;
      localStorage.setItem('atelier-offline-ready', '1');
      toast('Atelier PDF est prêt hors connexion : il fonctionnera même sans réseau.', { duration: 8000 });
    } catch { /* stockage indisponible (navigation privée) : pas de message */ }
  });
}

initRecovery(); // travail interrompu la dernière fois ?

window.__atelier = { state, findObject }; // utile pour le débogage
