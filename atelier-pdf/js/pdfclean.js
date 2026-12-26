// Structure interne des PDF : ce qui doit vraiment disparaître (pages retirées ou caviardées), et ce qui doit
// survivre quand un document est réassemblé (signets, liens, titre, auteur, pièces jointes).
import { PDFLib } from './core.js';

const { PDFName, PDFRef, PDFArray, PDFDict, PDFNumber, PDFString, PDFHexString, PDFRawStream, PDFPageLeaf, PDFObjectCopier, decodePDFRawStream,
  pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = PDFLib;
const N = k => PDFName.of(k);
const isStr = v => v instanceof PDFString || v instanceof PDFHexString;
const bytesToStr = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };
const dictOf = o => (o instanceof PDFDict ? o : o?.dict instanceof PDFDict ? o.dict : null);
const get = (ctx, d, k) => ctx.lookup(d?.get(N(k)));

/* ------------------------------------------------ nettoyage */
/**
 * Retire du fichier tout ce que le document n'utilise plus. pdf-lib garde sinon les anciens objets : le contenu
 * d'une page retirée ou caviardée resterait lisible avec un simple logiciel d'analyse.
 */
export async function purge(doc) {
  await doc.flush();
  const ctx = doc.context, live = new Set(doc.getPages().map(p => p.ref));
  // pages absentes du document, mais encore citées quelque part (lien, note, champ…)
  for (const [ref, o] of ctx.enumerateIndirectObjects()) {
    if ((o instanceof PDFPageLeaf || (o instanceof PDFDict && o.get(N('Type')) === N('Page'))) && !live.has(ref)) ctx.delete(ref);
  }
  const seen = new Set(), todo = Object.values(ctx.trailerInfo).filter(Boolean);
  while (todo.length) {
    const o = todo.pop();
    if (o instanceof PDFRef) { if (!seen.has(o)) { seen.add(o); const x = ctx.lookup(o); if (x) todo.push(x); } }
    else if (o instanceof PDFArray) todo.push(...o.asArray());
    else { const d = dictOf(o); if (d) todo.push(...d.values()); }
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref)) ctx.delete(ref);
}

/** Texte d'instructions d'une page ou d'un bloc ; lève une erreur s'il est illisible. */
function contentOf(ctx, c) {
  c = ctx.lookup(c);
  if (!c) return '';
  if (c instanceof PDFArray) return c.asArray().map(x => contentOf(ctx, x)).join('\n');
  if (c.getUnencodedContents) return bytesToStr(c.getUnencodedContents()); // ajouté par pdf-lib, pas encore enregistré
  if (c instanceof PDFRawStream) return bytesToStr(decodePDFRawStream(c).decode());
  throw new Error('Contenu de page illisible');
}
/** Images et blocs réellement dessinés par une page (les ressources peuvent en citer d'autres). */
function drawnNames(ctx, node) {
  const xo = get(ctx, node.Resources(), 'XObject'), names = new Set(), todo = [contentOf(ctx, node.Contents())];
  while (todo.length) {
    for (const m of todo.pop().matchAll(/\/([^\s/<>[\](){}%]+)\s+Do\b/g)) {
      const name = N(m[1]); if (names.has(name)) continue;
      names.add(name);
      // bloc sans ressources propres : il utilise celles de la page
      const x = ctx.lookup(xo?.get(name));
      if (x instanceof PDFRawStream && x.dict.get(N('Subtype')) === N('Form') && !x.dict.get(N('Resources'))) todo.push(contentOf(ctx, x));
    }
  }
  return names;
}
const xobjects = (ctx, node) => get(ctx, node.Resources(), 'XObject');

/** Pages dont on ne peut pas dire si elles dessinent une image d'une page caviardée : à convertir elles aussi. */
export function doubtfulPages(doc, indexes) {
  const ctx = doc.context, pages = doc.getPages(), secret = new Set();
  for (const i of indexes) for (const v of xobjects(ctx, pages[i].node)?.values?.() || []) secret.add(v);
  return pages.map((p, i) => i).filter(i => {
    if (indexes.includes(i) || !(xobjects(ctx, pages[i].node)?.values?.() || []).some(v => secret.has(v))) return false;
    try { drawnNames(ctx, pages[i].node); return false; } catch { return true; }
  });
}

/** Une page ne garde que les images et blocs qu'elle dessine (certains fichiers citent ceux de tout le document dans chaque page). */
function trimResources(ctx, node, secret) {
  const res = node.Resources(); if (!res) return;
  const own = res.clone(ctx), xo = get(ctx, res, 'XObject');
  if (xo instanceof PDFDict && xo.values().some(v => secret.has(v))) {
    const used = drawnNames(ctx, node), left = xo.clone(ctx);
    for (const k of xo.keys()) if (!used.has(k)) left.delete(k);
    own.set(N('XObject'), left);
  }
  node.set(N('Resources'), own);
}
/** Retire des champs de formulaire (et leur contenu) d'après leurs cadres. */
function dropWidgets(doc, gone) {
  const ctx = doc.context, form = get(ctx, doc.catalog, 'AcroForm');
  if (!(form instanceof PDFDict)) return;
  form.delete(N('XFA')); // copie de toutes les valeurs du formulaire
  const seen = new Set();
  const hidden = o => { const d = ctx.lookup(o); if (!(d instanceof PDFDict)) return true; const k = get(ctx, d, 'Kids'); if (k instanceof PDFArray && k.size()) return k.asArray().every(hidden); const f = get(ctx, d, 'F'); return f instanceof PDFNumber && !!(f.asNumber() & 0x22); };
  const keep = o => {
    if (gone.has(o) || seen.has(o)) return false;
    seen.add(o);
    const d = ctx.lookup(o); if (!(d instanceof PDFDict)) return false;
    const kids = get(ctx, d, 'Kids');
    if (!(kids instanceof PDFArray) || !kids.size()) return true;
    const left = kids.asArray().filter(keep);
    if (!left.length || (left.length < kids.size() && left.every(hidden))) { if (o instanceof PDFRef) ctx.delete(o); return false; }
    d.set(N('Kids'), ctx.obj(left));
    return true;
  };
  const fields = get(ctx, form, 'Fields');
  const left = fields instanceof PDFArray ? fields.asArray().filter(keep) : [];
  if (left.length) form.set(N('Fields'), ctx.obj(left)); else doc.catalog.delete(N('AcroForm'));
}

/**
 * Caviardage : remplace des pages par leur image, sur place (signets et liens vers elles restent valables), et retire
 * tout ce qui pourrait encore contenir leur texte. items : [{ index, jpg, w, h }]
 */
export async function replaceByImages(doc, items) {
  const ctx = doc.context, pages = doc.getPages(), nodes = items.map(it => pages[it.index].node), erased = new Set(nodes);
  // images communes à plusieurs pages : les autres pages ne gardent que celles qu'elles dessinent
  const secret = new Set(nodes.flatMap(n => xobjects(ctx, n)?.values?.() || []));
  const parents = new Set();
  for (const { node } of pages) {
    if (!erased.has(node)) trimResources(ctx, node, secret);
    for (const k of ['AF', 'PieceInfo', 'B']) node.delete(N(k));
    for (let p = node.Parent(); p && !parents.has(p); p = p.Parent()) parents.add(p);
  }
  for (const p of parents) p.delete(N('Resources'));

  const gone = new Set();
  for (const n of nodes) for (const r of n.Annots()?.asArray() || []) if (r instanceof PDFRef) gone.add(r);
  dropWidgets(doc, gone);
  for (const r of gone) ctx.delete(r);

  for (const [i, it] of items.entries()) {
    const node = nodes[i], img = await doc.embedJpg(it.jpg);
    for (const k of node.keys()) if (k !== N('Type') && k !== N('Parent')) node.delete(k);
    const box = ctx.obj([0, 0, it.w, it.h]);
    node.set(N('MediaBox'), box); node.set(N('CropBox'), box); node.set(N('Rotate'), ctx.obj(0));
    node.set(N('Resources'), ctx.obj({ XObject: { Im0: img.ref } }));
    node.set(N('Contents'), ctx.register(ctx.flateStream(`q ${it.w} 0 0 ${it.h} 0 0 cm /Im0 Do Q`)));
  }
  // balises d'accessibilité (elles répètent le texte), pièces jointes (factures électroniques), données de logiciels
  for (const k of ['StructTreeRoot', 'MarkInfo', 'PieceInfo', 'AF', 'Threads', 'Collection']) doc.catalog.delete(N(k));
  get(ctx, doc.catalog, 'Names')?.delete?.(N('EmbeddedFiles'));
  await purge(doc);
}

/* ------------------------------------------------ formulaires figés */
/** Dessine les champs dans les pages et retire le formulaire. Un champ sans apparence n'empêche pas les autres. */
export function flattenForm(doc) {
  const ctx = doc.context;
  if (!get(ctx, doc.catalog, 'AcroForm')) return;
  for (const page of doc.getPages()) {
    const annots = page.node.Annots(); if (!annots) continue;
    const left = [], ops = [];
    for (const r of annots.asArray()) {
      const a = ctx.lookup(r);
      if (!(a instanceof PDFDict) || a.get(N('Subtype')) !== N('Widget')) { left.push(r); continue; }
      try {
        const flags = get(ctx, a, 'F'); if (flags instanceof PDFNumber && flags.asNumber() & 0x22) continue; // invisible à l'écran
        let ref = get(ctx, a, 'AP')?.get(N('N')), ap = ctx.lookup(ref);
        if (ap instanceof PDFDict) { // case à cocher : une apparence par état
          const st = get(ctx, a, 'AS') || N('Off');
          ref = ap.get(st); ap = ctx.lookup(ref);
        }
        const d = ap && !(ap instanceof PDFDict) ? dictOf(ap) : null;
        if (!d || !(ref instanceof PDFRef)) continue;
        const nums = (x, k, def) => { const v = get(ctx, x, k); return v instanceof PDFArray ? v.asArray().map(n => ctx.lookup(n).asNumber()) : def; };
        const rc = nums(a, 'Rect'), bb = nums(d, 'BBox', [0, 0, 1, 1]), m = nums(d, 'Matrix', [1, 0, 0, 1, 0, 0]);
        if (!rc) continue;
        const pts = [[0, 1], [2, 1], [0, 3], [2, 3]].map(([i, j]) => [m[0] * bb[i] + m[2] * bb[j] + m[4], m[1] * bb[i] + m[3] * bb[j] + m[5]]);
        const X = pts.map(p => p[0]), Y = pts.map(p => p[1]), x0 = Math.min(...X), y0 = Math.min(...Y), w = Math.max(...X) - x0, h = Math.max(...Y) - y0;
        if (!w || !h) continue;
        const sx = Math.abs(rc[2] - rc[0]) / w, sy = Math.abs(rc[3] - rc[1]) / h;
        d.set(N('Subtype'), N('Form'));
        ops.push(pushGraphicsState(), concatTransformationMatrix(sx, 0, 0, sy, Math.min(rc[0], rc[2]) - x0 * sx, Math.min(rc[1], rc[3]) - y0 * sy),
          drawObject(page.node.newXObject('Champ', ref)), popGraphicsState());
      } catch (e) { console.warn('Champ non figé', e); }
    }
    if (ops.length) page.pushOperators(...ops);
    page.node.set(N('Annots'), ctx.obj(left));
  }
  doc.catalog.delete(N('AcroForm'));
}

/** Noms des champs qui portent déjà une signature électronique. */
export function signedFields(doc) {
  const ctx = doc.context, out = new Set(), seen = new Set();
  const walk = (o, prefix, ft) => {
    if (seen.has(o)) return; seen.add(o);
    const d = ctx.lookup(o); if (!(d instanceof PDFDict)) return;
    const t = get(ctx, d, 'T'), name = isStr(t) ? (prefix ? prefix + '.' : '') + t.decodeText() : prefix, type = get(ctx, d, 'FT') || ft;
    if (type === N('Sig') && get(ctx, d, 'V') instanceof PDFDict) out.add(name);
    for (const k of get(ctx, d, 'Kids')?.asArray?.() || []) walk(k, name, type);
  };
  try { for (const f of get(ctx, get(ctx, doc.catalog, 'AcroForm'), 'Fields')?.asArray?.() || []) walk(f, '', null); } catch (e) { console.warn('Signatures', e); }
  return out;
}

/* ------------------------------------------------ liens, signets, pièces jointes */
/** Contenu d'un arbre de noms : [[clé, valeur]…] */
function nameTree(ctx, root) {
  const out = [], seen = new Set(), todo = [root];
  while (todo.length) {
    const d = ctx.lookup(todo.pop()); if (!(d instanceof PDFDict) || seen.has(d)) continue; seen.add(d);
    const names = get(ctx, d, 'Names')?.asArray?.() || [];
    for (let i = 0; i + 1 < names.length; i += 2) { const k = ctx.lookup(names[i]); if (isStr(k)) out.push([k, names[i + 1]]); }
    todo.push(...(get(ctx, d, 'Kids')?.asArray?.() || []));
  }
  return out;
}
/** Renvoie une fonction qui traduit une destination (page, nom…) en { index, rest }, ou null. */
function destinations(doc) {
  const ctx = doc.context, at = new Map(doc.getPages().map((p, i) => [p.ref, i])), named = new Map();
  const names = get(ctx, doc.catalog, 'Names');
  if (names) for (const [k, v] of nameTree(ctx, names.get(N('Dests')))) named.set(bytesToStr(k.asBytes()), v);
  const old = get(ctx, doc.catalog, 'Dests');
  if (old instanceof PDFDict) for (const [k, v] of old.entries()) named.set(k.decodeText(), v);
  const resolve = (d, depth = 0) => {
    d = ctx.lookup(d);
    if (depth > 4 || !d) return null;
    if (isStr(d)) return resolve(named.get(bytesToStr(d.asBytes())), depth + 1);
    if (d instanceof PDFName) return resolve(named.get(d.decodeText()), depth + 1);
    if (d instanceof PDFDict) return resolve(d.get(N('D')), depth + 1);
    if (!(d instanceof PDFArray) || !d.size()) return null;
    const p = d.get(0), index = p instanceof PDFRef ? at.get(p) : p instanceof PDFNumber ? p.asNumber() : undefined;
    return index == null ? null : { index, rest: d.asArray().slice(1).map(x => ctx.lookup(x)).filter(x => !dictOf(x) && !(x instanceof PDFArray)) };
  };
  return resolve;
}
const MARK = 'AtelierCible';
/**
 * À faire avant de copier des pages : un lien vers une autre page emporterait cette page entière, cachée, dans la copie.
 * La cible est notée par son numéro ; relinkPages() rétablit ensuite le lien.
 */
export function detachLinks(doc) {
  const ctx = doc.context, resolve = destinations(doc), seen = new Set(), shared = new Set();
  for (const { node } of doc.getPages()) for (const v of new Set(xobjects(ctx, node)?.values?.() || [])) (seen.has(v) ? shared : seen).add(v);
  for (const page of doc.getPages()) {
    if (shared.size) try { trimResources(ctx, page.node, shared); } catch (e) { console.warn('Ressources de page', e); }
    for (const k of ['B', 'AA', 'StructParents']) page.node.delete(N(k));
    for (const r of page.node.Annots()?.asArray() || []) {
      const a = ctx.lookup(r); if (!(a instanceof PDFDict)) continue;
      a.delete(N('P'));
      if (a.get(N('Subtype')) !== N('Link')) continue;
      const act = get(ctx, a, 'A'), goTo = act instanceof PDFDict && act.get(N('S')) === N('GoTo');
      if (!a.get(N('Dest')) && !goTo) continue;
      const t = resolve(a.get(N('Dest')) || act.get(N('D')));
      a.delete(N('Dest')); if (goTo) a.delete(N('A'));
      a.set(N(MARK), ctx.obj(t ? [t.index, ...t.rest] : [-1]));
    }
  }
}
/** Après la copie : refOf(numéro d'origine) donne la nouvelle page, ou rien si elle n'est pas dans le document. */
export function relinkPage(page, refOf) {
  const ctx = page.doc.context, annots = page.node.Annots(); if (!annots) return;
  const left = annots.asArray().filter(r => {
    const a = ctx.lookup(r); if (!(a instanceof PDFDict)) return false;
    const m = get(ctx, a, MARK); if (!m) return true;
    a.delete(N(MARK));
    const ref = refOf(m.get(0).asNumber()); if (!ref) return false; // la page visée n'est plus là
    a.set(N('Dest'), ctx.obj([ref, ...m.asArray().slice(1)]));
    return true;
  });
  page.node.set(N('Annots'), ctx.obj(left));
}

/** Signets d'un document, indépendants du fichier. */
export function readOutline(doc) {
  const ctx = doc.context, resolve = destinations(doc), seen = new Set();
  const level = (first, depth) => {
    const out = [];
    for (let r = first; r && !seen.has(r) && depth < 30;) {
      seen.add(r);
      const d = ctx.lookup(r); if (!(d instanceof PDFDict)) break;
      const act = get(ctx, d, 'A'), s = act instanceof PDFDict ? act.get(N('S')) : null, count = get(ctx, d, 'Count'), uri = s === N('URI') ? get(ctx, act, 'URI') : null;
      out.push({ title: get(ctx, d, 'Title'), to: d.get(N('Dest')) ? resolve(d.get(N('Dest'))) : s === N('GoTo') ? resolve(act.get(N('D'))) : null, uri: isStr(uri) ? uri : null,
        flags: get(ctx, d, 'F'), color: get(ctx, d, 'C')?.asArray?.().map(x => ctx.lookup(x)), open: count instanceof PDFNumber && count.asNumber() > 0, kids: level(d.get(N('First')), depth + 1) });
      r = d.get(N('Next'));
    }
    return out;
  };
  try { const root = get(ctx, doc.catalog, 'Outlines'); return root instanceof PDFDict ? level(root.get(N('First')), 0) : []; }
  catch (e) { console.warn('Signets', e); return []; }
}
/** Signets d'un document → signets du nouveau document (ceux des pages absentes sont retirés). */
export function mapOutline(items, refOf) {
  return items.flatMap(it => {
    const kids = mapOutline(it.kids, refOf), ref = it.to && refOf(it.to.index);
    return isStr(it.title) && (ref || it.uri || kids.length) ? [{ ...it, dest: ref ? [ref, ...it.to.rest] : null, kids }] : [];
  });
}
export function writeOutline(doc, items) {
  if (!items.length) return;
  const ctx = doc.context;
  const write = (list, parent) => {
    const refs = list.map(() => ctx.nextRef()); let shown = 0;
    list.forEach((it, i) => {
      const d = ctx.obj({ Title: it.title, Parent: parent }); shown++;
      if (i) d.set(N('Prev'), refs[i - 1]);
      if (i < refs.length - 1) d.set(N('Next'), refs[i + 1]);
      if (it.dest) d.set(N('Dest'), ctx.obj(it.dest)); else if (it.uri) d.set(N('A'), ctx.obj({ S: 'URI', URI: it.uri }));
      if (it.flags instanceof PDFNumber) d.set(N('F'), it.flags);
      if (it.color?.length === 3) d.set(N('C'), ctx.obj(it.color));
      if (it.kids.length) { const k = write(it.kids, refs[i]); d.set(N('First'), k.refs[0]); d.set(N('Last'), k.refs.at(-1)); d.set(N('Count'), ctx.obj(it.open ? k.shown : -k.shown)); if (it.open) shown += k.shown; }
      ctx.assign(refs[i], d);
    });
    return { refs, shown };
  };
  const root = ctx.nextRef(), top = write(items, root);
  ctx.assign(root, ctx.obj({ Type: 'Outlines', First: top.refs[0], Last: top.refs.at(-1), Count: top.shown }));
  doc.catalog.set(N('Outlines'), root);
}

/** Titre, auteur, sujet… repris du document d'origine. */
export function copyInfo(from, to) {
  try {
    const src = from.context.lookup(from.context.trailerInfo.Info), dst = to.context.lookup(to.context.trailerInfo.Info);
    if (src instanceof PDFDict && dst instanceof PDFDict) for (const k of ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'CreationDate']) { const v = get(from.context, src, k); if (isStr(v)) dst.set(N(k), v); else dst.delete(N(k)); }
    const lang = get(from.context, from.catalog, 'Lang'); if (isStr(lang)) to.catalog.set(N('Lang'), lang);
  } catch (e) { console.warn('Titre et auteur', e); }
}
/** Pièces jointes de plusieurs documents, réunies dans le nouveau. */
export function copyAttachments(sources, to) {
  const files = new Map();
  for (const from of sources) {
    try {
      const ctx = from.context, copier = PDFObjectCopier.for(ctx, to.context);
      for (const [k, v] of nameTree(ctx, get(ctx, from.catalog, 'Names')?.get(N('EmbeddedFiles')))) {
        const base = k.decodeText(); let name = base;
        for (let i = 2; files.has(name); i++) name = `${base} (${i})`;
        const c = copier.copy(v); files.set(name, c instanceof PDFRef ? c : to.context.register(c));
      }
    } catch (e) { console.warn('Pièces jointes', e); }
  }
  if (!files.size) return;
  const list = [...files].map(([k, v]) => [PDFHexString.fromText(k), v]).sort((a, b) => (a[0].asString() < b[0].asString() ? -1 : 1));
  to.catalog.set(N('Names'), to.context.obj({ EmbeddedFiles: { Names: list.flat() } }));
}
