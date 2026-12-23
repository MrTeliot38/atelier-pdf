import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { demarrer, ouvrir, pdfTexte, pdfScan, deposer, charger, menu, enregistrer, lireTexte, encre } from './outils.js';

let S, ctx, page;
before(async () => { S = await demarrer(); });
after(async () => { await S?.fin(); });
beforeEach(async () => { ctx = await S.navigateur.newContext({ acceptDownloads: true, viewport: { width: 1500, height: 900 }, serviceWorkers: 'block' }); page = await ouvrir(ctx, S.url); });
afterEach(async () => { const e = page.erreurs; await ctx.close(); assert.deepEqual(e, [], 'aucune erreur dans l\'application'); });

const garder = (nom, b) => { if (process.env.SORTIE) fs.writeFileSync(`${process.env.SORTIE}/${nom}`, b); };
const ajouterTexte = (texte) => page.evaluate(async t => {
  const { state, commit, emit, uid } = await import('./js/core.js');
  state.pages[0].objects.push({ id: uid(), type: 'text', x: 60, y: 300, w: 300, h: 20, text: t, font: 'helvetica', size: 14, color: '#111111', bold: false, italic: false, align: 'left', lineHeight: 1.2 });
  commit(); emit('objects-changed');
}, texte);
const reprise = p => p.waitForSelector('.recover-list', { timeout: 8000 });

test('ouvrir, ajouter un texte, enregistrer', async () => {
  await charger(page, 'essai.pdf', await pdfTexte(page, ['Bonjour le monde', 'Deuxième page']));
  await ajouterTexte('Texte ajouté');
  const t = await lireTexte(page, await enregistrer(page));
  assert.match(t[0], /Bonjour le monde/); assert.match(t[0], /Texte ajouté/); assert.match(t[1], /Deuxième page/);
  assert.equal(await page.evaluate(() => window.__atelier.state.dirty), false);
});

test('mot de passe : fichier chiffré, refusé sans mot de passe, texte modifiable à la réouverture', async () => {
  await charger(page, 'secret.pdf', await pdfTexte(page, ['Information secrète']));
  await ajouterTexte('Été à Noël');
  await menu(page, 'protect');
  await page.fill('.modal input >> nth=0', 'clé-Ünique 42'); await page.fill('.modal input >> nth=1', 'clé-Ünique 42');
  await page.click('.modal .btn.primary');
  const b = await enregistrer(page); garder('protege.pdf', b);
  assert.ok(b.includes('/AESV3')); assert.ok(!b.includes('Information'));
  await assert.rejects(lireTexte(page, b), /password/i); await assert.rejects(lireTexte(page, b, 'faux'), /password/i);
  assert.match((await lireTexte(page, b, 'clé-Ünique 42'))[0], /Information secrète.*Été à Noël/);
  // réouverture : mauvais mot de passe, puis le bon ; le texte reste du texte et le document reste protégé
  await deposer(page, 'protege.pdf', b);
  await page.fill('.modal input[type=password]', 'faux'); await page.click('.modal .btn.primary');
  await page.waitForSelector('text=Mot de passe incorrect');
  await page.fill('.modal input[type=password]', 'clé-Ünique 42'); await page.click('.modal .btn.primary');
  await page.waitForFunction(() => document.querySelectorAll('.tab').length === 2);
  assert.equal(await page.evaluate(() => [...window.__atelier.state.sources.values()].at(-1).raster), false);
  await ajouterTexte('Ajout ensuite');
  const c = await enregistrer(page); garder('protege2.pdf', c);
  await assert.rejects(lireTexte(page, c), /password/i);
  assert.match((await lireTexte(page, c, 'clé-Ünique 42'))[0], /Information secrète.*Ajout ensuite/);
  // protection retirée
  await menu(page, 'protect'); await page.click('.modal .btn.danger');
  assert.match((await lireTexte(page, await enregistrer(page)))[0], /Information secrète/);
});

test('mot de passe : les champs de formulaire restent des champs', async () => {
  const b = await page.evaluate(async () => {
    const { encryptPdf } = await import('./js/protect.js'), d = await window.PDFLib.PDFDocument.create(), p = d.addPage([400, 400]);
    const f = d.getForm().createTextField('nom'); f.setText('Dupont'); f.addToPage(p, { x: 50, y: 300, width: 200, height: 24 });
    return [...await encryptPdf(await d.save(), 'abcd')];
  });
  garder('formulaire.pdf', Buffer.from(b));
  await deposer(page, 'f.pdf', Buffer.from(b));
  await page.fill('.modal input[type=password]', 'abcd'); await page.click('.modal .btn.primary');
  await page.waitForSelector('input.ff');
  assert.equal(await page.evaluate(() => [...window.__atelier.state.sources.values()][0].raster), false);
  assert.equal(await page.inputValue('input.ff'), 'Dupont');
});

test('scan : le texte lu est ajouté, invisible, et reconnu à la réouverture', { timeout: 180000 }, async () => {
  const scan = await pdfScan(page, ['Réunion du personnel', 'Rendez-vous mardi à la cantine', 'Merci de votre présence']);
  assert.equal((await lireTexte(page, scan))[0].trim(), '');
  await charger(page, 'scan.pdf', scan);
  await menu(page, 'ocr'); await page.click('.modal .btn.primary');
  await page.waitForFunction(() => !document.querySelector('.modal') && window.__atelier.state.dirty, null, { timeout: 150000 });
  const b = await enregistrer(page); garder('scan.pdf', b);
  const t = (await lireTexte(page, b))[0];
  assert.match(t, /Réunion du personnel/); assert.match(t, /mardi à la cantine/);
  assert.ok(Math.abs(await encre(page, scan) - await encre(page, b)) < 0.0005, 'l\'aspect ne change pas');
  // réouverture : encore considéré comme un scan (police cherchée sur l'image), et pas de doublon
  await charger(page, 'scan2.pdf', b);
  const r = await page.evaluate(async () => { const { getLines } = await import('./js/textdetect.js'), l = await getLines(window.__atelier.state.pages[0]); return { kind: l.kind, n: l.lines.length, mots: l.lines[0].words.map(w => w.text), x: l.lines[0].x, base: l.lines[0].base }; });
  assert.equal(r.kind, 'ocr'); assert.equal(r.n, 3); assert.deepEqual(r.mots, ['Réunion', 'du', 'personnel']);
  assert.ok(Math.abs(r.x - 62.4) < 3 && Math.abs(r.base - 124.8) < 3, `position ${r.x}, ${r.base}`);
  await page.evaluate(async () => { const { runOcr } = await import('./js/textdetect.js'); await runOcr(window.__atelier.state.pages[0]); });
  assert.equal((await lireTexte(page, await enregistrer(page)))[0].match(/Réunion/g).length, 1);
});

test('scan : un mot caviardé ou masqué ne réapparaît pas dans le texte invisible', { timeout: 180000 }, async () => {
  await charger(page, 'scan.pdf', await pdfScan(page, ['Nom du salarié', 'Matricule 48151623', 'Fin du document']));
  for (const type of ['rect', 'redact']) {
    await page.evaluate(async type => {
      const { state, commit, uid } = await import('./js/core.js'), { runOcr, hasOcr } = await import('./js/textdetect.js');
      if (!hasOcr(state.pages[0])) await runOcr(state.pages[0]);
      state.pages[0].objects = [{ id: uid(), type, x: 40, y: 140, w: 500, h: 32, color: '#000000' }]; commit();
    }, type);
    const b = await enregistrer(page), t = (await lireTexte(page, b))[0];
    assert.doesNotMatch(t, /48151623|Matricule/);
    if (type === 'rect') assert.match(t, /Fin du document/);
  }
});

test('filigrane : une fois par page, même pivotée, et retirable', async () => {
  await charger(page, 'f.pdf', await pdfTexte(page, ['Un', 'Deux']));
  await page.evaluate(async () => (await import('./js/pagesPanel.js')).rotatePages([window.__atelier.state.pages[1].id], 90));
  await menu(page, 'watermark'); await page.fill('.modal input.input', 'CONFIDENTIEL'); await page.click('.modal .btn.primary');
  assert.equal(await page.locator('.obj.watermark').count(), 2);
  const b = await enregistrer(page); garder('filigrane.pdf', b);
  assert.deepEqual((await lireTexte(page, b)).map(t => (t.match(/CONFIDENTIEL/g) || []).length), [1, 1]);
  // le texte monte de gauche à droite dans les deux orientations
  const angles = await page.evaluate(async b => { const { pdfjsLib, PDFJS_OPTS } = await import('./js/core.js'), pdf = await pdfjsLib.getDocument({ ...PDFJS_OPTS, data: new Uint8Array(b) }).promise, o = [];
    for (const i of [1, 2]) { const p = await pdf.getPage(i), v = p.getViewport({ scale: 1 }), it = (await p.getTextContent()).items.find(x => x.str === 'CONFIDENTIEL'), m = pdfjsLib.Util.transform(v.transform, it.transform);
      const a = Math.atan2(m[1], m[0]), k = Math.hypot(m[2], m[3]) * 0.36; // du bas des lettres au milieu
      o.push([Math.round(a * 180 / Math.PI), Math.round(m[4] + Math.cos(a) * it.width / 2 + Math.sin(a) * k - v.width / 2), Math.round(m[5] + Math.sin(a) * it.width / 2 - Math.cos(a) * k - v.height / 2)]); } return o; }, [...b]);
  assert.deepEqual(angles.map(a => a[0]), [-55, -35]);
  for (const [, x, y] of angles) assert.ok(Math.abs(x) < 4 && Math.abs(y) < 4, `centré : ${x}, ${y}`);
  await menu(page, 'watermark'); await page.click('.modal .btn.danger');
  assert.equal(await page.locator('.obj.watermark').count(), 0);
});

test('reprise du travail après une fermeture brutale', async () => {
  await charger(page, 'rapport.pdf', await pdfTexte(page, ['Rapport annuel']));
  await ajouterTexte('Phrase non enregistrée');
  await page.evaluate(async () => (await import('./js/recovery.js')).syncRecovery());
  // une deuxième fenêtre ouverte en même temps ne doit rien proposer
  const autre = await ouvrir(ctx, S.url); await autre.waitForTimeout(1200);
  assert.equal(await autre.locator('.recover-list').count(), 0); await autre.close();
  // arrêt brutal du navigateur : aucun événement de fermeture
  const cdp = await ctx.newCDPSession(page); cdp.send('Page.crash').catch(() => {}); await page.waitForEvent('crash');
  const p2 = await ouvrir(ctx, S.url); await reprise(p2);
  await p2.click('.modal .btn.primary'); await p2.waitForSelector('.tab');
  await p2.waitForFunction(() => window.__atelier.state.dirty);
  const t = (await lireTexte(p2, await enregistrer(p2)))[0];
  assert.match(t, /Rapport annuel.*Phrase non enregistrée/);
  // enregistré : il ne reste aucune copie
  await p2.evaluate(async () => (await import('./js/recovery.js')).syncRecovery());
  assert.equal(await p2.evaluate(() => new Promise(r => { const q = indexedDB.open('atelier-pdf-recuperation'); q.onsuccess = () => { const c = q.result.transaction(['docs', 'files']), a = c.objectStore('docs').count(), b = c.objectStore('files').count(); c.oncomplete = () => r(a.result + b.result); }; })), 0);
  assert.deepEqual(p2.erreurs, []);
});

test('reprise : la copie d\'un document protégé est illisible sans son mot de passe', async () => {
  await charger(page, 'paie.pdf', await pdfTexte(page, ['Salaire confidentiel']));
  await page.evaluate(async () => { const { state, emit } = await import('./js/core.js'); state.password = 'motdepasse'; state.dirty = true; emit('history'); await (await import('./js/recovery.js')).syncRecovery(); });
  const brut = await page.evaluate(() => new Promise(r => { const q = indexedDB.open('atelier-pdf-recuperation'); q.onsuccess = () => { const c = q.result.transaction(['docs', 'files']), a = c.objectStore('docs').getAll(), b = c.objectStore('files').getAll(); c.oncomplete = () => r([a.result[0].data, ...b.result].map(u => new TextDecoder('latin1').decode(u)).join('')); }; }));
  assert.ok(brut.length > 500); assert.doesNotMatch(brut, /%PDF|objects|formValues/);
  const cdp = await ctx.newCDPSession(page); cdp.send('Page.crash').catch(() => {}); await page.waitForEvent('crash');
  const p2 = await ouvrir(ctx, S.url); await reprise(p2); await p2.click('.modal .btn.primary');
  await p2.fill('.modal input[type=password]', 'motdepasse'); await p2.click('.modal .btn.primary'); await p2.waitForSelector('.tab');
  assert.equal(await p2.evaluate(() => window.__atelier.state.password), 'motdepasse');
});

test('scan : un moteur de lecture incomplet donne une erreur, pas une attente sans fin', { timeout: 30000 }, async () => {
  await page.route('**/*.traineddata', r => r.fulfill({ status: 404 }));
  const scan = [...await pdfScan(page, ['Bonjour'])];
  const r = await page.evaluate(async b => { const { makeSearchable } = await import('./js/ocrlayer.js'); return makeSearchable(new Uint8Array(b), () => {}, { stop: false }).then(() => 'ok', () => 'erreur'); }, scan);
  assert.equal(r, 'erreur');
});
