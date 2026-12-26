// Petit serveur local + Chrome : de quoi ouvrir l'application comme une personne le ferait.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

export const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const APP = path.join(RACINE, 'atelier-pdf');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.wasm': 'application/wasm' };

export async function demarrer() {
  const serveur = http.createServer((q, r) => {
    const rel = decodeURIComponent(new URL(q.url, 'http://x').pathname), f = path.join(APP, rel === '/' ? 'index.html' : rel);
    if (!f.startsWith(APP) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
  });
  await new Promise(ok => serveur.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${serveur.address().port}/`;
  const navigateur = await chromium.launch({ channel: process.env.NAVIGATEUR || 'chrome', headless: true });
  return { url, navigateur, fin: async () => { await navigateur.close(); serveur.close(); } };
}

/** Nouvelle page de l'application, avec la liste des erreurs rencontrées. */
export async function ouvrir(ctx, url, { langue = 'fr' } = {}) {
  const page = await ctx.newPage();
  page.erreurs = [];
  page.on('pageerror', e => page.erreurs.push(String(e)));
  page.on('console', m => { if (/Content Security Policy/i.test(m.text())) page.erreurs.push(m.text()); });
  await page.addInitScript(l => { try { if (!localStorage.getItem('atelierpdf.lang')) localStorage.setItem('atelierpdf.lang', l); } catch {} }, langue);
  await page.goto(url);
  await page.waitForFunction(() => window.__atelier);
  return page;
}

/** PDF de texte : une page par élément de la liste. */
export const pdfTexte = (page, pages) => page.evaluate(async textes => {
  const { PDFDocument, StandardFonts } = window.PDFLib, d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (const t of textes) d.addPage([595, 842]).drawText(t, { x: 60, y: 700, size: 18, font: f });
  return [...await d.save()];
}, pages).then(a => Buffer.from(a));

/** « Scan » : le texte n'existe que sous forme d'image. */
export const pdfScan = (page, lignes) => page.evaluate(async ls => {
  const c = document.createElement('canvas'); c.width = 1240; c.height = 1754;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#111'; x.font = '40px Arial';
  ls.forEach((l, i) => x.fillText(l, 130, 260 + i * 80));
  const jpg = await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92))).arrayBuffer();
  const d = await window.PDFLib.PDFDocument.create(); d.addPage([595, 842]).drawImage(await d.embedJpg(jpg), { x: 0, y: 0, width: 595, height: 842 });
  return [...await d.save()];
}, lignes).then(a => Buffer.from(a));

export async function deposer(page, nom, contenu) {
  const avant = await page.locator('.tab').count();
  await page.setInputFiles('#fileInput', { name: nom, mimeType: 'application/pdf', buffer: contenu });
  return avant;
}
export async function charger(page, nom, contenu) {
  const avant = await deposer(page, nom, contenu);
  await page.waitForFunction(n => document.querySelectorAll('.tab').length > n, avant);
}
export const menu = async (page, action) => { await page.click('#btnMenu'); await page.click(`#mainMenu [data-act="${action}"]`); };
export async function enregistrer(page) {
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('#btnDownload')]);
  return fs.readFileSync(await d.path());
}
/** Texte de chaque page d'un PDF, lu par pdf.js. */
export const lireTexte = (page, contenu, password) => page.evaluate(async ({ b, password }) => {
  const { pdfjsLib, PDFJS_OPTS } = await import('./js/core.js');
  const pdf = await pdfjsLib.getDocument({ ...PDFJS_OPTS, data: new Uint8Array(b), password }).promise, out = [];
  for (let i = 1; i <= pdf.numPages; i++) out.push((await (await pdf.getPage(i)).getTextContent()).items.map(x => x.str).join(' ').replace(/\s+/g, ' '));
  return out;
}, { b: [...contenu], password });
/** Couleurs différentes du blanc sur l'image d'une page (0 à 1). */
export const encre = (page, contenu, password) => page.evaluate(async ({ b, password }) => {
  const { pdfjsLib, PDFJS_OPTS } = await import('./js/core.js');
  const p = await (await pdfjsLib.getDocument({ ...PDFJS_OPTS, data: new Uint8Array(b), password }).promise).getPage(1), v = p.getViewport({ scale: 1 });
  const c = document.createElement('canvas'); c.width = v.width; c.height = v.height;
  await p.render({ canvas: c, viewport: v }).promise;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 740) n++;
  return n / (d.length / 4);
}, { b: [...contenu], password });
/** Cherche des mots partout dans un fichier PDF, même dans les objets que rien n'affiche (contenus décompressés). */
export const fouiller = (page, contenu, mots) => page.evaluate(async ({ b, mots }) => {
  const L = window.PDFLib, d = await L.PDFDocument.load(new Uint8Array(b), { updateMetadata: false }), vus = new Set();
  const lat = u => { let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return s; };
  for (const [, o] of d.context.enumerateIndirectObjects()) {
    let t = String(o);
    if (o instanceof L.PDFRawStream) try { t += lat(L.decodePDFRawStream(o).decode()); } catch { t += lat(o.contents); }
    t += t.replace(/<([0-9A-Fa-f]+)>/g, (_, h) => h.replace(/../g, x => String.fromCharCode(parseInt(x, 16)))).replaceAll('\0', '');
    for (const m of mots) if (t.includes(m)) vus.add(m);
  }
  return [...vus];
}, { b: [...contenu], mots });
