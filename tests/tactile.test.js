// Gestes au doigt sur un téléphone : la signature doit rester attachée à la page.
import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { demarrer, ouvrir, pdfTexte, charger } from './outils.js';

let S, ctx, page, cdp;
before(async () => { S = await demarrer(); });
after(async () => { await S?.fin(); });
beforeEach(async () => {
  ctx = await S.navigateur.newContext({ viewport: { width: 412, height: 883 }, deviceScaleFactor: 2.6, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  page = await ouvrir(ctx, S.url); cdp = await ctx.newCDPSession(page);
  await charger(page, 'contrat.pdf', await pdfTexte(page, ['Contrat', 'Page deux', 'Page trois']));
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 300; c.height = 120;
    const x = c.getContext('2d'); x.lineWidth = 8; x.beginPath(); x.moveTo(10, 100); x.bezierCurveTo(80, 0, 150, 160, 290, 20); x.stroke();
    const { state } = await import('./js/core.js'), { armSignature } = await import('./js/tools.js');
    state.assets.set('sig', { dataUrl: c.toDataURL(), mime: 'image/png', w: 300, h: 120 });
    armSignature('sig');
  });
  const b = await page.locator('.page').first().boundingBox();
  await doigts('touchStart', [b.x + b.width / 2, b.y + b.height / 2]); await doigts('touchEnd');
  await page.waitForSelector('.obj.img.is-selected');
});
afterEach(async () => { const e = page.erreurs; await ctx.close(); assert.deepEqual(e, []); });

const doigts = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
/** Position de la signature dans la page : dans le document (points) et à l'écran (fraction de la page). */
const etat = () => page.evaluate(() => {
  const o = window.__atelier.state.pages[0].objects[0], p = document.querySelector('.page').getBoundingClientRect(), s = document.querySelector('.obj.img').getBoundingClientRect();
  return { x: o.x, y: o.y, fx: (s.left - p.left) / p.width, fy: (s.top - p.top) / p.height, fw: s.width / p.width, larg: p.width, transform: document.querySelector('#pages').style.transform, pinching: document.body.classList.contains('pinching'), zoom: window.__atelier.state.zoom };
});
const colle = (a, b, quand) => { for (const k of ['x', 'y', 'fx', 'fy', 'fw']) assert.ok(Math.abs(a[k] - b[k]) < (k.length > 1 ? 0.01 : 0.01), `${quand} : ${k} ${a[k]} → ${b[k]}`); };
const centre = async () => { const b = await page.locator('.obj.img').boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };

for (const [nom, d2, premier] of [['un doigt sur la signature', [0, 160], 0], ['un doigt sur la signature, levé en dernier', [0, 160], 1], ['deux doigts sur la signature', [34, 0], 0], ['deux doigts sur la signature, levés dans l\'autre ordre', [34, 0], 1]])
  test(`zoom à deux doigts, ${nom} : elle suit le document`, async () => {
    const a = await etat(), [cx, cy] = await centre();
    let p1 = [cx - 10, cy], p2 = [cx - 10 + d2[0], cy + d2[1]];
    await doigts('touchStart', p1); await doigts('touchMove', [p1[0] - 2, p1[1]]); await doigts('touchStart', p1, p2);
    for (let i = 1; i <= 8; i++) {
      p1 = [cx - 10 - i * 5, cy - i * 5]; p2 = [cx - 10 + d2[0] + i * 6, cy + d2[1] + i * 5];
      await doigts('touchMove', p1, p2);
    }
    const m = await etat(); assert.ok(m.larg > a.larg * 1.1, 'la page grandit pendant le geste'); colle(a, m, 'pendant');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: (premier ? p1 : p2)[0], y: (premier ? p1 : p2)[1], id: premier ? 0 : 1 }] });
    await doigts('touchEnd');
    const z = await etat(); colle(a, z, 'après');
    assert.equal(z.transform, ''); assert.equal(z.pinching, false); assert.ok(z.zoom > a.zoom * 1.1);
  });

const glisser = async ([x, y], dx, dy) => {
  await doigts('touchStart', [x, y]);
  for (let i = 1; i <= 8; i++) { await doigts('touchMove', [x + dx * i / 8, y + dy * i / 8]); await page.waitForTimeout(16); }
  await doigts('touchEnd'); await page.waitForTimeout(120);
};
const defil = () => page.evaluate(() => document.querySelector('#mat').scrollTop);

test('glisser un doigt : déplace la signature sélectionnée, sinon fait défiler le document', async () => {
  const a = await etat(), s0 = await defil();
  await glisser(await centre(), 40, 60);
  const b = await etat(); assert.ok(b.x > a.x + 20 && b.y > a.y + 40, 'sélectionnée : elle se déplace'); assert.equal(await defil(), s0);
  await doigts('touchStart', [60, 200]); await doigts('touchEnd');
  await page.waitForFunction(() => !window.__atelier.state.selected);
  await glisser(await centre(), 0, -160);
  const c = await etat(); colle(b, c, 'défilement'); assert.ok(await defil() > s0 + 60, 'le document défile');
  // un toucher la sélectionne de nouveau
  await doigts('touchStart', await centre()); await doigts('touchEnd');
  await page.waitForSelector('.obj.img.is-selected');
});

test('zoom à deux doigts avec un outil de tracé : aucune forme parasite', async () => {
  for (const outil of ['annot', 'mask', 'redact', 'highlight', 'text', 'mark']) {
    await page.evaluate(async t => { const { setTool, select } = await import('./js/tools.js'); select(null); setTool(t); document.querySelector('#inspector').hidden = true; }, outil);
    await doigts('touchStart', [100, 200]); await doigts('touchMove', [104, 204]); await doigts('touchStart', [104, 204], [250, 350]);
    for (let i = 1; i <= 5; i++) await doigts('touchMove', [104 - i * 3, 204], [250 + i * 3, 350]);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: 89, y: 204, id: 0 }] }); await doigts('touchEnd');
    assert.equal(await page.evaluate(() => window.__atelier.state.pages[0].objects.length), 1, outil);
    assert.equal(await page.locator('.ghost-shape, .ghost-rect').count(), 0, outil);
  }
});
