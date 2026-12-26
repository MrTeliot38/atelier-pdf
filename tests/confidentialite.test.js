// Ce qui est caviardé ou retiré ne doit plus se trouver nulle part dans le fichier ; ce qui est gardé doit le rester.
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { demarrer, ouvrir, pdfTexte, charger, enregistrer, lireTexte, fouiller } from './outils.js';

let S, ctx, page;
before(async () => { S = await demarrer(); });
after(async () => { await S?.fin(); });
beforeEach(async () => { ctx = await S.navigateur.newContext({ acceptDownloads: true, viewport: { width: 1500, height: 900 }, serviceWorkers: 'block' }); page = await ouvrir(ctx, S.url); });
afterEach(async () => { const e = page.erreurs; await ctx.close(); assert.deepEqual(e, [], 'aucune erreur dans l\'application'); });

const MOTS = ['TEXTESECRET', 'CHAMPSECRET', 'NOTESECRETE', 'BALISESECRETE', 'JOINTSECRET', 'IMAGESECRETE'];
/** Trois pages ; tout ce que la première contient de secret, à tous les endroits où un PDF peut le garder. */
const dossier = (o = {}) => page.evaluate(async ({ o, MOTS }) => {
  const L = window.PDFLib, { PDFName: N, PDFString: P } = L, d = await L.PDFDocument.create(), c = d.context, f = await d.embedFont('Helvetica');
  const p = [0, 1, 2].map(() => d.addPage([595, 842])), [T, C, NO, B, J, I] = MOTS;
  d.setTitle('Titre du dossier'); d.setAuthor('Autrice');
  p[0].drawText(T + ' 123', { x: 60, y: 700, size: 18, font: f }); p[1].drawText('Page deux', { x: 60, y: 700, size: 18, font: f }); p[2].drawText('Page trois', { x: 60, y: 700, size: 18, font: f });
  const form = d.getForm(), t = form.createTextField('nom'); t.setText(C); t.addToPage(p[0], { x: 60, y: 560, width: 200, height: 24 });
  if (o.sansP) t.acroField.getWidgets().forEach(w => w.dict.delete(N.of('P')));
  const v = form.createTextField('ville'); v.setText('Marseille'); v.addToPage(p[1], { x: 60, y: 560, width: 200, height: 24 });
  c.lookup(d.catalog.get(N.of('AcroForm'))).set(N.of('XFA'), P.of(C));
  p[0].node.addAnnot(c.register(c.obj({ Type: 'Annot', Subtype: 'Text', Rect: [60, 600, 80, 620], Contents: P.of(NO) })));
  // liens : sommaire (page 3) → pages 1 et 2, dont un par nom ; signets
  const lien = (r, x) => p[2].node.addAnnot(c.register(c.obj({ Type: 'Annot', Subtype: 'Link', Rect: r, ...x })));
  lien([60, 690, 200, 720], { Dest: [p[0].ref, 'Fit'] }); lien([60, 640, 200, 670], { A: { S: 'GoTo', D: P.of('deux') } }); lien([60, 600, 200, 630], { A: { S: 'URI', URI: P.of('https://example.org') } });
  const [ol, a, b] = [c.nextRef(), c.nextRef(), c.nextRef()];
  c.assign(a, c.obj({ Title: P.of('Un'), Parent: ol, Next: b, Dest: [p[0].ref, 'Fit'] })); c.assign(b, c.obj({ Title: P.of('Deux'), Parent: ol, Prev: a, Dest: P.of('deux') }));
  c.assign(ol, c.obj({ Type: 'Outlines', First: a, Last: b, Count: 2 })); d.catalog.set(N.of('Outlines'), ol);
  // balises d'accessibilité
  const st = c.nextRef(); c.assign(st, c.obj({ Type: 'StructTreeRoot', K: [c.register(c.obj({ S: 'P', P: st, Pg: p[0].ref, ActualText: P.of(B) }))] })); d.catalog.set(N.of('StructTreeRoot'), st);
  // ressources communes à toutes les pages : l'image de la page 1 est citée partout
  const img = c.register(c.flateStream(I, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 10, 10] }));
  p[0].pushOperators(L.drawObject('ImS')); const commun = c.register(c.obj({ XObject: { ImS: img } }));
  await d.flush();
  for (const q of p) { q.node.Resources().set(N.of('XObject'), c.lookup(commun).get(N.of('XObject'))); }
  await d.attach(new TextEncoder().encode(J), 'facture.xml', { mimeType: 'text/xml' });
  await d.flush();
  c.lookup(c.lookup(d.catalog.get(N.of('Names')))).set(N.of('Dests'), c.obj({ Names: [P.of('deux'), [p[1].ref, 'Fit']] }));
  return [...await d.save({ updateFieldAppearances: false })];
}, { o, MOTS }).then(a => Buffer.from(a));
/** Ce qu'un lecteur PDF voit : signets, liens, champs… */
const etat = b => page.evaluate(async b => {
  const { pdfjsLib, PDFJS_OPTS } = await import('./js/core.js'), pdf = await pdfjsLib.getDocument({ ...PDFJS_OPTS, data: new Uint8Array(b) }).promise;
  const cible = async d => { if (typeof d === 'string') d = await pdf.getDestination(d); return d ? 1 + await pdf.getPageIndex(d[0]) : null; };
  const liens = []; for (let i = 1; i <= pdf.numPages; i++) for (const a of await (await pdf.getPage(i)).getAnnotations()) if (a.subtype === 'Link') liens.push(a.url || await cible(a.dest));
  const info = (await pdf.getMetadata()).info, pj = await pdf.getAttachments();
  return { pages: pdf.numPages, titre: info.Title, auteur: info.Author, signets: await Promise.all((await pdf.getOutline() || []).map(async o => [o.title, await cible(o.dest)])), liens, jointes: pj ? pj.size ?? Object.keys(pj).length : 0,
    champs: (await window.PDFLib.PDFDocument.load(new Uint8Array(b))).getForm().getFields().map(f => f.getName() + '=' + f.getText()) };
}, [...b]);
const poser = (i, o) => page.evaluate(async ({ i, o }) => { const { state, uid, commit, emit } = await import('./js/core.js'); state.pages[i].objects.push({ id: uid(), ...o }); commit(); emit('objects-changed'); }, { i, o });
const construire = ids => page.evaluate(async ids => { const { state } = await import('./js/core.js'), { buildPdf } = await import('./js/export.js'); return [...await buildPdf(ids && ids.map(i => state.pages[i].id))]; }, ids).then(a => Buffer.from(a));
const REDACT = { type: 'redact', x: 0, y: 100, w: 595, h: 250, color: '#000000' };

test('caviarder : plus aucune trace dans le fichier, le reste est intact', async () => {
  for (const sansP of [false, true]) {
    const b = await dossier({ sansP }); assert.deepEqual((await fouiller(page, b, MOTS)).sort(), [...MOTS].sort(), 'le document d\'essai contient bien les secrets');
    await charger(page, 'dossier.pdf', b); await poser(0, REDACT);
    const s = await enregistrer(page), e = await etat(s);
    assert.deepEqual(await fouiller(page, s, MOTS), []);
    assert.deepEqual((await lireTexte(page, s)).map(t => t.trim()), ['', 'Page deux', 'Page trois']);
    assert.deepEqual(e.champs, ['ville=Marseille']); assert.deepEqual(e.signets, [['Un', 1], ['Deux', 2]]); assert.deepEqual(e.liens, [1, 2, 'https://example.org/']);
  }
});
test('caviarder puis réorganiser, extraire, diviser, réduire : aucune trace', async () => {
  await charger(page, 'dossier.pdf', await dossier()); await poser(0, REDACT);
  assert.deepEqual(await fouiller(page, await construire([2, 0]), MOTS), []);
  const autres = await page.evaluate(async () => { const { splitPdf } = await import('./js/split.js'), { optimizeImages } = await import('./js/compress.js'), { buildPdf } = await import('./js/export.js');
    return [...(await splitPdf([[0, 1], [2]], 'x')).map(f => [...f.bytes]), [...(await optimizeImages(await buildPdf(), { dpi: 110, q: 0.5 })).bytes]]; });
  for (const a of autres) assert.deepEqual(await fouiller(page, Buffer.from(a), MOTS), []);
});
test('page retirée ou extraite à part : elle ne reste pas cachée dans le fichier', async () => {
  await charger(page, 'dossier.pdf', await dossier());
  assert.deepEqual(await fouiller(page, await construire([2]), [...MOTS, 'Page deux']), []);
  const parts = await page.evaluate(async () => (await (await import('./js/split.js')).splitPdf([[0], [1, 2]], 'x')).map(f => [...f.bytes]));
  assert.deepEqual(await fouiller(page, Buffer.from(parts[1]), MOTS), []);
  assert.deepEqual((await etat(Buffer.from(parts[1]))).liens, [1, 'https://example.org/']);
});
test('supprimer une page garde signets, liens, titre, auteur et pièces jointes', async () => {
  await charger(page, 'dossier.pdf', await dossier());
  await page.evaluate(async () => { const { state, commit, emit } = await import('./js/core.js'); state.pages.splice(0, 1); commit(); emit('pages-changed'); });
  const s = await enregistrer(page), e = await etat(s);
  assert.deepEqual({ ...e, champs: 0 }, { pages: 2, titre: 'Titre du dossier', auteur: 'Autrice', signets: [['Deux', 1]], liens: [1, 'https://example.org/'], jointes: 1, champs: 0 });
  assert.match((await lireTexte(page, s))[0], /Page deux.*Marseille/, 'le champ rempli reste visible');
  assert.deepEqual(await fouiller(page, s, MOTS.filter(m => m !== 'JOINTSECRET')), []);
});

test('formulaire : lettres d\'autres langues, emoji', async () => {
  const f = await page.evaluate(async () => { const d = await window.PDFLib.PDFDocument.create(), a = d.addPage([595, 842]), F = d.getForm(); for (const [i, n] of ['a', 'b', 'c'].entries()) F.createTextField(n).addToPage(a, { x: 60, y: 700 - i * 40, width: 300, height: 24 }); return [...await d.save()]; });
  await charger(page, 'form.pdf', Buffer.from(f));
  const v = ['Łukasz Żółć', 'Иван → Αθήνα', 'ok 👍'];
  for (let i = 0; i < 3; i++) { await page.locator('input.ff').nth(i).fill(v[i]); await page.locator('input.ff').nth(i).blur(); }
  const b = await enregistrer(page);
  assert.deepEqual((await etat(b)).champs, ['a', 'b', 'c'].map((n, i) => n + '=' + v[i]));
  assert.equal(await page.locator('#toasts .toast', { hasText: '👍' }).count(), 1);
  await page.evaluate(async () => { const { state, commit, emit } = await import('./js/core.js'); state.pages.push({ id: 'blanche', src: null, index: null, w: 595, h: 842, rot: 0, objects: [] }); commit(); emit('pages-changed'); });
  const t = (await lireTexte(page, await enregistrer(page)))[0]; assert.match(t, /Łukasz Żółć/); assert.match(t, /Иван/);
});
test('texte ajouté : lettres d\'autres langues, avertissement sinon', async () => {
  await charger(page, 't.pdf', await pdfTexte(page, ['Bonjour']));
  const T = { type: 'text', x: 60, w: 400, h: 20, size: 14, color: '#111111', align: 'left', lineHeight: 1.2 };
  await poser(0, { ...T, y: 300, text: 'Łukasz Иван', font: 'times' }); await poser(0, { ...T, y: 340, text: 'Voilà 名', font: 'helvetica' });
  const t = (await lireTexte(page, await enregistrer(page)))[0];
  assert.match(t, /Łukasz Иван/); assert.match(t, /Voilà \?/);
  assert.equal(await page.locator('#toasts .toast', { hasText: '名' }).count(), 1);
});

test('photo : redressée dans le PDF, sans position GPS', async () => {
  for (const [sens, L] of [[1, 800], [6, 800], [8, 800], [3, 800], [6, 3600]]) {
    const j = Buffer.from(await page.evaluate(async W => { const c = document.createElement('canvas'), H = W / 2; c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#00f'; x.fillRect(0, 0, W, H); x.fillStyle = '#f00'; x.fillRect(0, 0, W / 4, H); return [...new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9))).arrayBuffer())]; }, L));
    const tiff = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, sens, 0, 0, 0, 0, 0, 0]), seg = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, Buffer.from('POSITIONGPS')]);
    const tete = Buffer.from([0xff, 0xe1, 0, seg.length + 2]), n = await page.locator('.tab').count();
    await page.setInputFiles('#fileInput', { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([j.subarray(0, 2), tete, seg, j.subarray(2)]) });
    await page.waitForFunction(n => document.querySelectorAll('.tab').length > n, n);
    const b = await enregistrer(page); assert.ok(!b.includes('POSITIONGPS'));
    const cote = await page.evaluate(async b => {
      const { state, pdfjsLib, PDFJS_OPTS } = await import('./js/core.js'), o = state.pages[0].objects[0], p = await (await pdfjsLib.getDocument({ ...PDFJS_OPTS, data: new Uint8Array(b) }).promise).getPage(1), v = p.getViewport({ scale: 1 }), c = document.createElement('canvas');
      c.width = v.width; c.height = v.height; await p.render({ canvas: c, viewport: v }).promise;
      const rouge = (x, y) => { const d = c.getContext('2d').getImageData(o.x + o.w * x, o.y + o.h * y, 1, 1).data; return d[0] > 200 && d[2] < 60; };
      return Object.entries({ haut: [0.5, 0.1], bas: [0.5, 0.9], gauche: [0.1, 0.5], droite: [0.9, 0.5] }).filter(([, a]) => rouge(...a)).map(([k]) => k).join();
    }, [...b]);
    assert.equal(cote, { 1: 'gauche', 3: 'droite', 6: 'haut', 8: 'bas' }[sens], `sens ${sens}, ${L} px`);
  }
});

test('document déjà signé : prévenu, pas de nouvelle signature dans ce cadre', async () => {
  const b = await page.evaluate(async () => { const L = window.PDFLib, d = await L.PDFDocument.create(), pg = d.addPage([595, 842]), c = d.context;
    const V = c.register(c.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', ByteRange: [0, 1, 2, 3], Contents: L.PDFHexString.of('00') })), w = (T, y, x) => { const r = c.register(c.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: L.PDFString.of(T), Rect: [60, y, 260, y + 50], F: 4, ...x })); pg.node.addAnnot(r); return r; };
    d.catalog.set(L.PDFName.of('AcroForm'), c.register(c.obj({ Fields: [w('faite', 500, { V }), w('vide', 400, {})], SigFlags: 3 }))); return [...await d.save()]; });
  await charger(page, 'signe.pdf', Buffer.from(b)); await page.waitForSelector('.ff-sig');
  assert.equal(await page.locator('.ff-sig').count(), 1); assert.equal(await page.locator('#toasts .toast', { hasText: 'signature électronique' }).count(), 1);
});
test('très grande page : aplatie et caviardée sans erreur', { timeout: 60000 }, async () => {
  const b = await page.evaluate(async () => { const d = await window.PDFLib.PDFDocument.create(); d.addPage([14400, 14400]).drawText('PLANSECRET', { x: 2000, y: 9000, size: 900 }); return [...await d.save()]; });
  await charger(page, 'plan.pdf', Buffer.from(b)); await poser(0, { ...REDACT, w: 500 });
  const s = await enregistrer(page); assert.ok(s.length > 30000); assert.deepEqual(await fouiller(page, s, ['PLANSECRET']), []);
});
