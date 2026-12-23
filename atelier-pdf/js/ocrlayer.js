// Scans « cherchables » : le texte lu sur l'image est ajouté au PDF, invisible, exactement par-dessus les mots.
// On peut alors le sélectionner, le copier et le rechercher dans n'importe quel lecteur PDF.
import { state, h, emit, toast, PDFLib, pdfjsLib, PDFJS_OPTS, fmtPages, sanitize, clamp } from './core.js';
import { modal } from './ui.js';
import { getLines, hasOcr, runOcr, recognizeCanvas, nativeTextLines, OCR_TAG } from './textdetect.js';

const { PDFName, PDFOperator, PDFOperatorNames: Op, StandardFonts, pushGraphicsState, popGraphicsState,
  beginText, endText, setTextRenderingMode, TextRenderingMode, setFontAndSize, setTextMatrix, showText } = PDFLib;

const inside = (cx, cy, r) => cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;

/** Lignes à écrire pour une page : texte lu, sans ce qui est déjà du texte, ni ce qui est masqué ou caviardé. */
export async function layerLines(page) {
  if (!hasOcr(page)) return [];
  const { lines, kind } = await getLines(page);
  if (kind !== 'ocr') return [];
  const known = (await nativeTextLines(page)).map(l => ({ x: l.x, y: l.top, w: l.w, h: l.bottom - l.top }));
  const hidden = page.objects.flatMap(o => [o.cover, o.type === 'rect' || o.type === 'redact' ? o : null]).filter(Boolean);
  const out = [];
  for (const L of lines) {
    const words = (L.words?.length ? L.words : [{ text: L.text, x0: L.x, x1: L.x + L.w }])
      .filter(w => { const cx = (w.x0 + w.x1) / 2, cy = (L.top + L.bottom) / 2; return ![...known, ...hidden].some(r => inside(cx, cy, r)); });
    if (words.length) out.push({ base: L.base, size: L.size, para: L.para, words });
  }
  return out;
}

/** Écrit les lignes (repère : origine en bas à gauche, hauteur H, déjà mis en place par l'appelant). */
export async function drawLayer(out, pg, lines, H, cache) {
  if (!lines.length) return;
  if (!cache.has('__ocr')) cache.set('__ocr', await out.embedFont(StandardFonts.Helvetica));
  const font = cache.get('__ocr'), name = pg.node.newFontDictionary('AtelierOCR', font.ref);
  const mark = (op, ...args) => PDFOperator.of(op, args);
  const ops = [pushGraphicsState()];
  let para = null;
  const close = () => { if (para !== null) ops.push(endText(), mark(Op.EndMarkedContent)); };
  for (const L of lines) {
    if (L.para !== para) {
      close(); para = L.para;
      // repère propre à Atelier PDF : à la réouverture, ce texte est reconnu comme venant d'un scan
      ops.push(mark(Op.BeginMarkedContent, PDFName.of(OCR_TAG)), beginText(), setTextRenderingMode(TextRenderingMode.Invisible));
    }
    const size = clamp(L.size, 2, 400);
    ops.push(setFontAndSize(name, size));
    L.words.forEach((w, i) => {
      const next = L.words[i + 1], txt = sanitize(w.text, font); if (!txt) return;
      const full = txt + (next ? ' ' : ''), natural = font.widthOfTextAtSize(full, size);
      const width = Math.max(0.5, (next ? Math.max(next.x0, w.x1) : w.x1) - w.x0);
      // chaque mot est étiré à sa largeur réelle sur l'image
      ops.push(setTextMatrix(width / natural, 0, 0, 1, w.x0, H - L.base), showText(font.encodeText(full)));
    });
  }
  close();
  ops.push(popGraphicsState());
  pg.pushOperators(...ops);
}

/** Pages sans texte : scans et photos (ni texte du PDF, ni lecture déjà faite). */
export async function pagesWithoutText(pages = state.pages) {
  const out = [];
  for (const p of pages) {
    if (hasOcr(p)) continue;
    if (!p.src && !p.objects.some(o => o.type === 'image')) continue;
    try { if ((await getLines(p)).kind === 'none') out.push(p); } catch {}
  }
  return out;
}

/** PDF du scanner : lit chaque page et renvoie le PDF avec le texte invisible. */
export async function makeSearchable(bytes, onProgress = () => {}, signal = {}) {
  const task = pdfjsLib.getDocument({ ...PDFJS_OPTS, data: bytes.slice() });
  try {
    const pdf = await task.promise, doc = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false }), cache = new Map();
    let words = 0;
    for (let i = 0; i < pdf.numPages; i++) {
      if (signal.stop) return null;
      const page = await pdf.getPage(i + 1), vp1 = page.getViewport({ scale: 1 }), scale = clamp(3400 / Math.max(vp1.width, vp1.height), 2, 5);
      const vp = page.getViewport({ scale }), c = document.createElement('canvas');
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      await page.render({ canvas: c, viewport: vp }).promise;
      const lines = await recognizeCanvas(c, scale, m => onProgress(i, pdf.numPages, m));
      c.width = c.height = 0;
      words += lines.reduce((n, l) => n + l.words.length, 0);
      await drawLayer(doc, doc.getPage(i), lines.map(L => (L.words.length ? L : { ...L, words: [{ text: L.text, x0: L.x, x1: L.x + L.w }] })), vp1.height, cache);
    }
    return { bytes: await doc.save({ useObjectStreams: true }), words };
  } finally { task.destroy(); }
}

/* ------------------------------------------------ fenêtre « Rendre les scans cherchables » */
export async function openOcrDialog() {
  const todo = await pagesWithoutText();
  const done = state.pages.filter(hasOcr).length;
  if (!todo.length) {
    toast(done ? 'Le texte des scans a déjà été lu : enregistrez le PDF pour qu\'il soit cherchable partout.' : 'Ce document contient déjà du vrai texte : il n\'y a rien à lire.', { duration: 6000 });
    return;
  }
  const signal = { stop: false };
  const label = h('p', { class: 'help', style: { margin: 0 }, 'aria-live': 'polite' }, ''), fill = h('div', {}), bar = h('div', { class: 'progress', hidden: true }, fill);
  const go = h('button', { class: 'btn primary', type: 'button' }, 'Lire le texte');
  const cancel = h('button', { class: 'btn outline', type: 'button', onclick: () => m.close() }, 'Annuler');
  const m = modal({ title: 'Rendre les scans cherchables', width: 500, body: [
    h('p', { style: { margin: 0 } }, todo.length === state.pages.length ? `Ce document est une image (${fmtPages(todo.length)}).` : `${fmtPages(todo.length)} sans texte dans ce document.`),
    h('p', { class: 'help', style: { margin: 0 } }, 'Atelier PDF lit le texte sur l\'image et l\'ajoute, invisible, au PDF enregistré : l\'aspect ne change pas, mais on peut ensuite rechercher, sélectionner et copier le texte partout. La lecture se fait sur votre appareil.'),
    bar, label,
  ], foot: [h('span', { class: 'grow' }), cancel, go], onClose: () => { signal.stop = true; } });
  go.onclick = async () => {
    go.disabled = true; bar.hidden = false;
    let read = 0, empty = 0;
    try {
      for (const [i, p] of todo.entries()) {
        if (signal.stop) break;
        label.textContent = `Lecture de la page ${i + 1} sur ${todo.length}…`;
        const lines = await runOcr(p, x => { fill.style.width = Math.round((i + (x.status === 'recognizing text' ? x.progress * 0.8 : x.status === 'refining' ? 0.8 + x.progress * 0.2 : 0)) / todo.length * 100) + '%'; });
        lines.length ? read++ : empty++;
      }
    } catch (e) { console.error(e); toast('La lecture du texte a échoué.', { error: true }); }
    if (read) { state.dirty = true; emit('history'); emit('ocr-ready'); }
    m.close();
    if (read) toast(`Texte lu sur ${fmtPages(read)}${empty ? ` (${fmtPages(empty)} sans texte lisible)` : ''}. Enregistrez le PDF pour le garder.`, { duration: 8000 });
    else if (empty) toast('Aucun texte lisible n\'a été trouvé.', { duration: 6000 });
  };
}
