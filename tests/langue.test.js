import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, ouvrir, pdfTexte, charger, menu } from './outils.js';
let S; before(async () => { S = await demarrer(); }); after(async () => { await S?.fin(); });

// textes encore en français parmi ceux qui sont affichés
const FR = /[àâçèêîôùûœ«»]|\b(le|la|les|une|des|du|sur|dans|pour|avec|votre|vos|est|sont|cette|ce|aucune?|ou|et|page affichée|fermer|annuler|enregistrer|ajouter|choisir|ouvrir|pages? à)\b/i;
const restes = p => p.evaluate(src => {
  const re = new RegExp(src, 'i'), out = new Set(), keep = '.layer-objects, .layer-text, .textLayer, #docName, .tab-name, .merge-name, [data-keep], [lang=fr], script, style';
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    if ((n.nodeType === 3 ? n.parentElement : n).closest(keep)) continue;
    for (const s of n.nodeType === 3 ? [n.data] : ['title', 'aria-label', 'placeholder'].map(a => n.getAttribute(a) || '')) if (re.test(s.replace(/“[^”]*”/g, ''))) out.add(s.trim());
  }
  return [...out];
}, FR.source);

test('interface en anglais : aucun texte français oublié', { timeout: 120000 }, async () => {
  const ctx = await S.navigateur.newContext({ viewport: { width: 1500, height: 900 }, locale: 'en-US', serviceWorkers: 'block' }), p = await ouvrir(ctx, S.url, { langue: 'en' });
  const vus = new Set(), noter = async ou => { await p.waitForTimeout(120); for (const s of await restes(p)) vus.add(ou + ' : ' + s); };
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'en');
  await noter('accueil');
  await charger(p, 'Facture et devis.pdf', await pdfTexte(p, ['Bonjour, ceci est la page', 'Deux', 'Trois']));
  assert.match(await p.innerText('.tab-name'), /Facture et devis/, 'le nom du fichier ne change pas');
  for (const o of await p.$$eval('[data-tool]', l => l.map(b => b.dataset.tool))) { await p.evaluate(async t => (await import('./js/tools.js')).setTool(t), o); await noter('outil ' + o); }
  await p.evaluate(async () => { (await import('./js/tools.js')).setTool('select'); const { state, emit } = await import('./js/core.js');
    for (const [i, type] of ['text', 'image', 'check', 'cover', 'highlight', 'redact', 'rect', 'arrow', 'stamp', 'note'].entries()) state.pages[0].objects.push({ id: 'z' + i, type, x: 50, y: 60 + i * 50, w: 120, h: 30, text: 'x', font: 'helvetica', size: 12, color: '#111111', lineHeight: 1.2, align: 'left', kind: 'check' }); emit('objects-changed'); });
  for (let i = 0; i < 10; i++) { await p.evaluate(async i => { const { select } = await import('./js/tools.js'); try { select('z' + i); } catch {} }, i); await noter('élément ' + i); }
  p.erreurs.length = 0; // éléments factices ci-dessus
  for (const a of ['watermark', 'ocr', 'protect', 'numbers', 'compress', 'merge', 'split', 'extract', 'recents', 'images', 'help', 'about']) {
    if (!await p.locator(`#mainMenu [data-act="${a}"]:not([hidden])`).count()) continue;
    await menu(p, a); await p.waitForTimeout(250); await noter('menu ' + a); await p.keyboard.press('Escape'); await p.waitForTimeout(80);
  }
  await p.click('#btnOrganize'); await p.locator('.thumb').first().click(); await noter('organiser'); await p.locator('.thumb').first().click({ button: 'right' }); await noter('menu page'); await p.click('.page-menu button >> nth=6'); await noter('déplacer'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
  await p.keyboard.press('Control+p'); await p.waitForTimeout(900); await noter('impression'); await p.keyboard.press('Escape');
  await p.keyboard.press('Control+f'); await noter('recherche'); await p.keyboard.press('Escape');
  await p.evaluate(async () => { (await import('./js/signature.js')).openSignatureDialog(); }); await noter('signature'); await p.keyboard.press('Escape');
  await p.evaluate(async () => { (await import('./js/share.js')).openShareDialog(); }); await noter('partage'); await p.keyboard.press('Escape');
  await p.evaluate(async () => { (await import('./js/scanner.js')).openScanner({}); }); await p.waitForTimeout(400); await noter('scanner');
  if (process.env.SORTIE) await p.screenshot({ path: process.env.SORTIE + '/anglais.png' });
  assert.deepEqual([...vus], []); assert.deepEqual(p.erreurs, []);
  await ctx.close();
});

test('traductions : pluriels, tailles et noms de fichiers', async () => {
  const ctx = await S.navigateur.newContext({ locale: 'en-US', serviceWorkers: 'block' }), p = await ouvrir(ctx, S.url, { langue: 'en' });
  const r = await p.evaluate(async l => { const { tr } = await import('./js/i18n.js'); return l.map(tr); }, ['3 pages ajoutées.', '1,2 Mo', '« Le devis et la note.pdf » est protégé par un mot de passe.', 'Texte inconnu', '3 pages numérotées. Un numéro se modifie comme un texte ; Annuler (Ctrl+Z) retire tout.']);
  assert.deepEqual(r, ['3 pages added.', '1.2 MB', '“Le devis et la note.pdf” is protected by a password.', 'Texte inconnu', '3 pages numbered. A number can be edited like any text; Undo (Ctrl+Z) removes them all.']);
  await ctx.close();
});
test('français : rien n\'est traduit', async () => {
  const ctx = await S.navigateur.newContext({ locale: 'fr-FR', serviceWorkers: 'block' }), p = await ouvrir(ctx, S.url);
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'fr'); assert.match(await p.innerText('body'), /Ouvrir/);
  await ctx.close();
});
