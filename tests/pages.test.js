// Organiser les pages : extraction, déplacement, grande vue
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { demarrer, ouvrir, pdfTexte, charger, menu, lireTexte } from './outils.js';

let S, ctx, page;
before(async () => { S = await demarrer(); });
after(async () => { await S?.fin(); });
const preparer = async opts => {
  ctx = await S.navigateur.newContext({ acceptDownloads: true, serviceWorkers: 'block', ...opts }); page = await ouvrir(ctx, S.url);
  await charger(page, 'dossier.pdf', await pdfTexte(page, ['Un', 'Deux', 'Trois', 'Quatre', 'Cinq', 'Six']));
};
beforeEach(() => preparer({ viewport: { width: 1400, height: 900 } }));
afterEach(async () => { const e = page.erreurs; await ctx.close(); assert.deepEqual(e, []); });

const ordre = () => page.evaluate(() => window.__atelier.state.pages.map(p => p.index + 1).join(''));
const telecharge = async fn => { const [d] = await Promise.all([page.waitForEvent('download'), fn()]); return { nom: d.suggestedFilename(), textes: await lireTexte(page, fs.readFileSync(await d.path())) }; };
const photo = n => process.env.SORTIE && page.screenshot({ path: `${process.env.SORTIE}/${n}.png` });
const actions = async (n, libelle) => { await page.locator('.thumb').nth(n - 1).click({ button: 'right' }); await page.click(`.page-menu button:has-text("${libelle}")`); };

test('extraire une seule page : menu de la page, avec les modifications', async () => {
  await page.evaluate(async () => { const { state, commit, uid } = await import('./js/core.js'); state.pages[2].objects.push({ id: uid(), type: 'text', x: 60, y: 300, w: 300, h: 20, text: 'Ajouté', font: 'helvetica', size: 14, color: '#111111', align: 'left', lineHeight: 1.2 }); commit(); });
  await page.locator('.thumb').nth(2).hover(); await page.locator('.thumb').nth(2).locator('.thumb-more').click(); await photo('menu-page');
  const r = await telecharge(() => page.click('text=Extraire cette page en PDF'));
  assert.equal(r.nom, 'dossier-page-3.pdf'); assert.equal(r.textes.length, 1); assert.match(r.textes[0], /Trois.*Ajouté/);
  assert.equal(await ordre(), '123456'); assert.equal(await page.evaluate(() => window.__atelier.state.dirty), true, 'le document reste à enregistrer');
});
test('extraire des pages depuis le menu principal', async () => {
  await menu(page, 'extract'); assert.equal(await page.locator('.pick.on').count(), 1, 'page affichée proposée'); await photo('extraire');
  await page.fill('.picker-range', '2-4');
  const r = await telecharge(() => page.click('.modal .btn.primary'));
  assert.equal(r.nom, 'dossier-pages-2-4.pdf'); assert.deepEqual(r.textes.map(t => t.trim()), ['Deux', 'Trois', 'Quatre']);
});
test('menu d\'une page : déplacer', async () => {
  await actions(3, 'Placer au début'); assert.equal(await ordre(), '312456');
  await actions(1, 'Reculer d\'une place'); assert.equal(await ordre(), '132456');
  await actions(6, 'Avancer d\'une place'); assert.equal(await ordre(), '132465');
  await actions(1, 'Placer à la fin'); assert.equal(await ordre(), '324651');
  await actions(6, 'Déplacer vers…'); await page.fill('.modal input', '3'); await page.keyboard.press('Enter'); await page.waitForFunction(() => !document.querySelector('.modal')); assert.equal(await ordre(), '321465');
  await page.keyboard.press('Control+z'); assert.equal(await ordre(), '324651');
});
test('grande vue : glisser une page, puis plusieurs, à la souris', async () => {
  await page.click('#btnOrganize'); await photo('organiser');
  const vers = async (a, b) => { const A = await page.locator('.thumb-box').nth(a - 1).boundingBox(), B = await page.locator('.thumb-box').nth(b - 1).boundingBox();
    await page.mouse.move(A.x + A.width / 2, A.y + A.height / 2); await page.mouse.down(); await page.mouse.move(A.x + A.width / 2 + 12, A.y + A.height / 2 + 6, { steps: 3 });
    await page.mouse.move(B.x + B.width / 2 + (b > a ? 20 : -20), B.y + B.height / 2, { steps: 12 }); await page.waitForTimeout(250); await page.mouse.up(); await page.waitForTimeout(250); };
  await vers(1, 3); assert.equal(await ordre(), '231456');
  assert.equal(await page.evaluate(() => window.__atelier.state.selectedPages.size), 0, 'glisser ne coche pas la page');
  await page.locator('.thumb').nth(0).click(); await page.locator('.thumb').nth(1).click(); assert.equal(await page.innerText('#selCount'), '2 pages sélectionnées'); await photo('organiser-selection');
  await page.click('[data-sel="move"]'); await page.fill('.modal input', '5'); await page.keyboard.press('Enter'); await page.waitForFunction(() => !document.querySelector('.modal')); assert.equal(await ordre(), '145623');
  await vers(6, 1); assert.equal(await ordre(), '231456', 'les deux pages cochées partent ensemble');
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.body.classList.contains('organizing')), false); assert.ok(await page.isVisible('#toolstrip'));
});
test('grande vue au téléphone : appui long puis glisser ; un glissé rapide fait défiler', async () => {
  await ctx.close(); await preparer({ viewport: { width: 412, height: 700 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const cdp = await ctx.newCDPSession(page), t = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p[0], y: p[1], id: 0 }] : [] });
  await page.tap('#btnToggleSidebar'); await photo('volet-telephone'); await page.tap('#btnOrganize'); await photo('organiser-telephone');
  const c = async n => { const b = await page.locator('.thumb-box').nth(n - 1).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const glisser = async (a, b, attente) => { await t('touchStart', a); await page.waitForTimeout(attente); for (let i = 1; i <= 12; i++) { await t('touchMove', [a[0] + (b[0] - a[0]) * i / 12, a[1] + (b[1] - a[1]) * i / 12]); await page.waitForTimeout(20); } await page.waitForTimeout(250); await t('touchEnd'); await page.waitForTimeout(300); };
  await glisser(await c(1), await c(3), 350); assert.equal(await ordre(), '231456');
  const [x, y] = await c(4); await glisser([x, y], [x, y - 120], 0); assert.equal(await ordre(), '231456', 'défiler ne déplace rien');
  await page.tap('.thumb >> nth=1'); await photo('organiser-telephone-selection');
  assert.equal(await page.innerText('#selCount'), '1 page sélectionnée');
  await page.locator('.thumb-more').nth(1).tap(); await photo('menu-telephone');
  const r = await telecharge(() => page.tap('text=Extraire cette page en PDF')); assert.equal(r.nom, 'dossier-page-2.pdf'); assert.match(r.textes[0], /Trois/);
});
