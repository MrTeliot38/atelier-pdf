// Reconnaissance visuelle de la police d'un texte (scan, photo, ou police absente de l'appareil).
// Principe : on découpe l'image de plusieurs mots du texte, puis on redessine chacun de ces mots avec
// chaque police candidate, dans ses quatre styles (normal, gras, italique, gras italique). On compare
// les proportions, la forme des lettres et l'épaisseur des traits ; la police qui ressemble le plus,
// sur l'ensemble des mots, l'emporte.
// Candidates : les polices fournies avec l'application (même résultat sur Windows, Android et dans le
// navigateur), les polices importées, et toutes les polices installées sur l'ordinateur.
// Pour aller vite avec plusieurs centaines de polices, on calcule d'abord, sans rien dessiner, les
// proportions de chaque mot dans chaque police : c'est un plafond du score final. Les polices sont ensuite
// comparées en détail de la plus prometteuse à la moins prometteuse, et la recherche s'arrête dès
// qu'aucune des suivantes ne peut plus l'emporter. Aucune police n'est écartée au hasard.
import { state, on, pdfjsLib, clamp, registerFontFamily } from './core.js';
import { listSystemFonts, systemFontsSupported, systemFontsGranted, loadSystemFamily, familyVariantBytes, isDesktop } from './systemfonts.js';

/**
 * Familles fournies avec l'application (sous-ensembles latins, licences libres) :
 *  - équivalents libres des polices de Windows et d'Office (affichés « Équivalent (≈ Police) ») ;
 *  - polices libres très répandues dans les documents (exact : c'est la police elle-même).
 * Si la vraie police (name ou aka) est installée sur l'ordinateur, c'est elle qui est utilisée.
 */
export const REF = [
  { name: 'Arial', file: 'LiberationSans', std: 'helvetica', clone: 'Liberation Sans', aka: ['Helvetica'] },
  { name: 'Times New Roman', file: 'LiberationSerif', std: 'times', clone: 'Liberation Serif', aka: ['Times'] },
  { name: 'Courier New', file: 'LiberationMono', std: 'courier', clone: 'Liberation Mono', aka: ['Courier'] },
  { name: 'Verdana', file: 'DejaVuSans', clone: 'DejaVu Sans' },
  { name: 'Tahoma', file: 'DejaVuSansCondensed', clone: 'DejaVu Sans Condensed' },
  { name: 'Calibri', file: 'Carlito', clone: 'Carlito' },
  { name: 'Cambria', file: 'Caladea', clone: 'Caladea' },
  { name: 'Georgia', file: 'Gelasio', clone: 'Gelasio' },
  { name: 'Segoe UI', file: 'Selawik', clone: 'Selawik' },
  { name: 'Century Gothic', file: 'TeXGyreAdventor', clone: 'TeX Gyre Adventor' },
  { name: 'Garamond', file: 'EBGaramond', clone: 'EB Garamond' },
  { name: 'Palatino Linotype', file: 'P052', clone: 'P052', aka: ['Book Antiqua', 'Palatino'] },
  { name: 'Bookman Old Style', file: 'URWBookman', clone: 'URW Bookman' },
  { name: 'Century Schoolbook', file: 'C059', clone: 'C059' },
  { name: 'Arial Narrow', file: 'NimbusSansNarrow', clone: 'Nimbus Sans Narrow' },
  { name: 'Comic Sans MS', file: 'ComicNeue', clone: 'Comic Neue' },
  { name: 'Franklin Gothic Book', file: 'LibreFranklin', clone: 'Libre Franklin', aka: ['Franklin Gothic Medium', 'Franklin Gothic'] },
  { name: 'Open Sans', file: 'OpenSans', exact: true },
  { name: 'Roboto', file: 'Roboto', exact: true },
  { name: 'Montserrat', file: 'Montserrat', exact: true },
  { name: 'Source Sans 3', file: 'SourceSans3', exact: true, aka: ['Source Sans Pro'] },
  { name: 'Poppins', file: 'Poppins', exact: true },
  { name: 'Raleway', file: 'Raleway', exact: true },
];
const VARIANTS = [['r', 400, 'normal'], ['b', 700, 'normal'], ['i', 400, 'italic'], ['bi', 700, 'italic']];
const refFamily = f => 'APref ' + f.file;
const refUrl = (f, vk) => new URL(`../vendor/fonts/ref/${f.file}-${vk}.ttf`, import.meta.url).href;
/** Nom affiché pour la police fournie : « Selawik (≈ Segoe UI) », ou le nom exact pour une police libre. */
export const refLabel = f => f.exact ? f.name : `${f.clone} (≈ ${f.name})`;
const refNames = f => [f.name, f.clone, ...(f.aka || [])].filter(Boolean).map(n => n.toLowerCase());
const REF_NAMES = new Set(REF.flatMap(refNames));

/**
 * Police fournie correspondant au nom d'une police de PDF (texte natif) : « ABCDEF+Calibri-Bold » → Calibri,
 * « ArialNarrow » → Arial Narrow, « TimesNewRomanPS-BoldMT » → Times New Roman, « BookAntiqua » → Palatino.
 * Le nom suffit alors : inutile de comparer les images. null si le nom ne correspond à aucune police fournie
 * (ou désigne une variante trop différente, comme Arial Black).
 */
const STYLE_WORDS = /(regular|roman|book|normal|light|semilight|semibold|demibold|demi|medium|bold|italic|oblique|it|bd)+$/;
const nrm = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
export function refForPdfName(pdfName) {
  const raw = (pdfName || '').replace(/^[A-Z]{6}\+/, '');
  if (!raw) return null;
  const strip = s => s.replace(/(psmt|mt|ps)$/, '');
  const tries = new Set();
  const full = strip(nrm(raw)), first = strip(nrm(raw.split(/[-,]/)[0]));
  for (const s of [full, first]) { tries.add(s); tries.add(strip(s.replace(STYLE_WORDS, ''))); }
  if (/narrow/i.test(raw) && /^(arial|helvetica)/i.test(raw)) tries.add('arialnarrow');
  let best = null, bestLen = 0;
  for (const f of REF) for (const n of refNames(f).map(nrm)) {
    for (const t of tries) if (t === n && n.length > bestLen) { best = f; bestLen = n.length; }
  }
  return best;
}

// polices de symboles, d'icônes ou d'écritures non latines : inutile de les essayer
const SKIP = /^ipa|^noto sans (cjk|mono cjk)|^wenquanyi|^droid sans fallback|symbol|wingdings|webdings|marlett|dings|emoji|mdl2|fluent|holomdl|ornament|bookshelf|outlook|mt extra|specialty|icons?$|barcode|code ?39|code ?128|cjk|gothic medium|mincho|ming|kai|song|hei|yahei|jhenghei|malgun|gulim|batang|dotum|meiryo|yu |nirmala|mangal|gautami|kartika|latha|raavi|shruti|tunga|vrinda|kalinga|leelawadee|iskoola|gadugi|ebrima|mongolian|myanmar|javanese|sinhala|tibetan|khmer|lao |thai|hebrew|arabic|urdu|devanagari|bengali|tamil|telugu|kannada|malayalam|gujarati|gurmukhi|ethiopic|georgian|armenian/i;

/* ---------- chargement des polices de référence (une fois) ---------- */
let refReady = null;
export function loadRefFonts() {
  if (!refReady) refReady = Promise.all(REF.flatMap(f => VARIANTS.map(async ([vk, weight, style]) => {
    const face = new FontFace(refFamily(f), `url("${refUrl(f, vk)}")`, { weight: String(weight), style });
    await face.load(); document.fonts.add(face);
  }))).catch(e => { refReady = null; throw e; });
  return refReady;
}

/* ---------- disponibilité réelle d'une police installée ---------- */
const probeCtx = document.createElement('canvas').getContext('2d');
const PROBE = 'mmmmmmmmmlliWwQqÉéàç0123';
const fallbackW = {};
for (const fb of ['monospace', 'serif', 'sans-serif']) { probeCtx.font = `40px ${fb}`; fallbackW[fb] = probeCtx.measureText(PROBE).width; }
const available = name => ['monospace', 'serif', 'sans-serif'].some(fb => { probeCtx.font = `40px "${name}", ${fb}`; return probeCtx.measureText(PROBE).width !== fallbackW[fb]; });

/** Polices de l'ordinateur (Windows, Chrome) : celles que l'affichage connaît par leur nom, et les autres
 *  (polices « cloud » d'Office comme Aptos) chargées depuis leurs fichiers. */
const MAX_BYTE_FAMILIES = 120;
let sysCache = null, sysLoading = null;
function systemCandidates() {
  if (sysCache) return Promise.resolve(sysCache);
  if (!sysLoading) sysLoading = (async () => {
    const out = [];
    if (systemFontsSupported() && await systemFontsGranted()) {
      try {
        const byBytes = [];
        for (const f of await listSystemFonts()) {
          if (SKIP.test(f.name) || REF_NAMES.has(f.name.toLowerCase())) continue;
          const bold = f.faces.some(x => !x.italic && x.weight >= 600), italic = f.faces.some(x => x.italic);
          const styles = VARIANTS.filter(([vk]) => vk === 'r' || (vk === 'b' && bold) || (vk === 'i' && italic) || (vk === 'bi' && bold && italic));
          if (available(f.name)) out.push({ name: f.name, css: f.name, styles, kind: 'sys' });
          else if (isDesktop() && byBytes.length < MAX_BYTE_FAMILIES) byBytes.push(f);
        }
        for (let i = 0; i < byBytes.length; i += 8) {
          await Promise.all(byBytes.slice(i, i + 8).map(async f => {
            const css = 'APsys ' + f.name, styles = [];
            for (const [vk, bytes] of Object.entries(await familyVariantBytes(f))) {
              const [, weight, style] = VARIANTS.find(v => v[0] === vk);
              try { const face = new FontFace(css, bytes, { weight: String(weight), style }); await face.load(); document.fonts.add(face); styles.push(VARIANTS.find(v => v[0] === vk)); } catch { /* police illisible */ }
            }
            if (styles.length) out.push({ name: f.name, css, styles, kind: 'sys' });
          }));
        }
      } catch (e) { console.warn('Polices de l\'ordinateur', e); }
    }
    sysCache = out;
    return out;
  })().finally(() => { sysLoading = null; });
  return sysLoading;
}

/** Toutes les candidates : polices fournies, polices importées, polices de l'ordinateur. */
let lastPool = 0;
async function candidates() {
  const list = REF.map(f => ({ name: f.name, std: f.std, ref: f, css: refFamily(f), styles: VARIANTS, kind: 'ref' }));
  for (const f of state.fonts.values()) {
    if (f.source !== 'import' || REF_NAMES.has(f.name.toLowerCase())) continue;
    const styles = VARIANTS.filter(([vk]) => f.variants[vk]);
    if (styles.length) list.push({ name: f.name, css: f.family, fontId: f.id, styles, kind: 'import' });
  }
  const all = list.concat(await systemCandidates());
  lastPool = all.length;
  return all;
}
// préparation en arrière-plan dès qu'un outil d'écriture est choisi : la première reconnaissance est plus rapide
on('tool', () => {
  if (state.tool !== 'edit' && state.tool !== 'fill') return;
  setTimeout(() => { loadRefFonts().catch(() => {}); systemCandidates().catch(() => {}); }, 400);
});

/** Nombre de polices comparées lors de la dernière reconnaissance. */
export const comparedFontCount = () => lastPool;

/* ---------- image d'une zone de la page ---------- */
async function cropRaster(page, rect, scale) {
  const W = Math.max(2, Math.ceil(rect.w * scale)), H = Math.max(2, Math.ceil(rect.h * scale));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  if (page.src) {
    const pdfPage = await state.sources.get(page.src).pdf.getPage(page.index + 1);
    const vp = pdfPage.getViewport({ scale, offsetX: -rect.x * scale, offsetY: -rect.y * scale });
    await pdfPage.render({ canvas: c, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS }).promise;
  } else {
    for (const o of page.objects) {
      if (o.type !== 'image') continue;
      const a = state.assets.get(o.asset); if (!a) continue;
      const img = new Image(); img.src = a.dataUrl; await img.decode();
      ctx.drawImage(img, (o.x - rect.x) * scale, (o.y - rect.y) * scale, o.w * scale, o.h * scale);
    }
  }
  return c;
}

/** Masque d'encre (noir sur blanc) recadré au plus juste ; ignore les petites taches isolées sur les bords. */
function inkMask(canvas) {
  const W = canvas.width, H = canvas.height;
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const lum = new Float32Array(W * H), hist = new Uint32Array(256);
  for (let i = 0; i < W * H; i++) { const l = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2]; lum[i] = l; hist[l | 0]++; }
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, t = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue; const wF = W * H - wB; if (!wF) break;
    sumB += i * hist[i]; const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) ** 2;
    if (v > best) { best = v; t = i; }
  }
  let edgeDark = 0, edgeN = 0;
  for (let x = 0; x < W; x++) for (const y of [0, H - 1]) { edgeN++; if (lum[y * W + x] < t) edgeDark++; }
  const darkInk = edgeDark < edgeN / 2;
  const ink = new Uint8Array(W * H);
  const colN = new Uint32Array(W), rowN = new Uint32Array(H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    if (darkInk ? lum[i] < t : lum[i] > t) { ink[i] = 1; colN[x]++; rowN[y]++; }
  }
  // cadrage : on écarte les lignes et colonnes de bord presque vides (poussières, bout de lettre voisine)
  // (seuil plafonné : sur une ligne longue, le jambage d'un seul « p » n'est pas une poussière)
  const minC = Math.max(1, H * 0.04), minR = Math.max(1, Math.min(W * 0.01, H * 0.04));
  let x0 = 0, x1 = W - 1, y0 = 0, y1 = H - 1;
  while (x0 < W && colN[x0] < minC) x0++;
  while (x1 > x0 && colN[x1] < minC) x1--;
  while (y0 < H && rowN[y0] < minR) y0++;
  while (y1 > y0 && rowN[y1] < minR) y1--;
  if (x1 - x0 < 4 || y1 - y0 < 3) return null;
  const out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  const o = out.getContext('2d'); const img = o.createImageData(out.width, out.height);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const v = ink[y * W + x] ? 0 : 255, j = ((y - y0) * out.width + (x - x0)) * 4;
    img.data[j] = img.data[j + 1] = img.data[j + 2] = v; img.data[j + 3] = 255;
  }
  o.putImageData(img, 0, 0);
  return out;
}

/* ---------- comparaison ---------- */
const GH = 32; // hauteur de comparaison (pixels)
const gridCanvas = document.createElement('canvas');
function grid(src, sx, sy, sw, sh, W, H) {
  gridCanvas.width = W; gridCanvas.height = H;
  const g = gridCanvas.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(src, sx, sy, sw, sh, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data, out = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) out[i] = 1 - d[i * 4] / 255;
  return out;
}
/** Flou léger (boîte 3×3) : tolère un décalage d'un pixel entre le scan et le dessin. */
function blur(a, W, H) {
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= H) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= W) continue; s += a[yy * W + xx]; n++; } }
    out[y * W + x] = s / n;
  }
  return out;
}
/** Corrélation normalisée (−1…1). */
function ncc(a, b) {
  const n = a.length; let ma = 0, mb = 0;
  for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
  ma /= n; mb /= n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
}
const inkSum = a => { let s = 0; for (const v of a) s += v; return s; };

const renderCanvas = document.createElement('canvas');
renderCanvas.width = 1200; renderCanvas.height = 160;
/** Dessine un texte et renvoie sa boîte d'encre (pour la comparer au scan). */
function renderInk(text, css, targetH = 0) {
  const ctx = renderCanvas.getContext('2d', { willReadFrequently: true });
  ctx.font = css;
  let m = ctx.measureText(text);
  // dessiné à la taille du scan puis seuillé comme lui : des traits d'épaisseur comparable
  if (targetH) {
    const f = targetH / Math.max(1, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent);
    css = css.replace(/72px/, (72 * f).toFixed(2) + 'px');
    ctx.font = css; m = ctx.measureText(text);
  }
  const left = m.actualBoundingBoxLeft, right = m.actualBoundingBoxRight, asc = m.actualBoundingBoxAscent, desc = m.actualBoundingBoxDescent;
  const w = Math.ceil(left + right) + 4, hh = Math.ceil(asc + desc) + 4;
  if (w < 6 || hh < 6) return null;
  // la toile ne fait que grandir : la redimensionner à chaque mot coûte cher
  if (w > renderCanvas.width || hh > renderCanvas.height) { renderCanvas.width = Math.max(w, renderCanvas.width); renderCanvas.height = Math.max(hh, renderCanvas.height); }
  ctx.font = css; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, hh);
  ctx.fillStyle = '#000'; ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, left + 2, asc + 2);
  if (targetH) {
    const img = ctx.getImageData(0, 0, w, hh), d = img.data;
    for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = d[i] < 128 ? 0 : 255;
    ctx.putImageData(img, 0, 0);
  }
  return { canvas: renderCanvas, sx: 2, sy: 2, sw: Math.max(1, left + right), sh: Math.max(1, asc + desc), aspect: (left + right) / Math.max(1, asc + desc) };
}

/* ---------- échantillons : mots bien lus ---------- */
const CLEAN = /^[\p{L}\p{N}'’.,;:!?()«»"\/&@-]+$/u;
function pickSamples(block) {
  const out = [];
  const words = [];
  for (const line of block.lines) for (const w of line.words || []) {
    const t = (w.text || '').trim();
    const signs = (t.match(/[\p{L}\p{N}]/gu) || []).length;
    if (!CLEAN.test(t) || signs < 2 || (w.conf ?? 100) < 55) continue;
    words.push({ text: t, rect: { x: w.x0 - 0.8, y: w.y0 - 0.8, w: w.x1 - w.x0 + 1.6, h: w.y1 - w.y0 + 1.6 }, size: line.size, n: signs });
  }
  // les mots les plus longs d'abord (plus de lettres = comparaison plus sûre), sans doublons
  const seen = new Set();
  for (const w of words.sort((a, b) => b.n - a.n)) {
    if (seen.has(w.text)) continue; seen.add(w.text);
    out.push(w); if (out.length >= 8) break;
  }
  // texte natif du PDF : la position exacte de chaque ligne est connue, pas celle des mots.
  // Les lignes sont donc comparées en entier (jamais coupées : la coupure se ferait au jugé).
  if (!words.length && block.lines.length && !block.lines.some(l => l.words)) {
    const lines = block.lines.map(l => ({ l, text: (l.text || '').replace(/\p{Cc}/gu, '').replace(/\s+/g, ' ').trim() }))
      .filter(x => (x.text.match(/[\p{L}\p{N}]/gu) || []).length >= 3 && x.l.w > 0)
      .sort((a, b) => Math.min(70, b.text.length) - Math.min(70, a.text.length));
    for (const { l, text } of lines.slice(0, 4)) {
      // jusqu'au bas des jambages (p, g, q), sans atteindre les accents de la ligne suivante
      const bottom = Math.max(l.bottom, (l.base ?? l.bottom) + l.size * 0.27);
      out.push({ text, rect: { x: l.x - 1, y: l.top - 1, w: l.w + 2, h: bottom - l.top + 2 }, size: l.size, n: Math.min(40, (text.match(/[\p{L}\p{N}]/gu) || []).length),
        line: true, adv: l.w, spaces: (text.match(/ /g) || []).length });
    }
    if (out.length) return out;
  }
  // peu de mots (date, numéro) : la ligne la plus longue en entier
  if (out.length < 3) {
    const line = [...block.lines].sort((a, b) => b.text.length - a.text.length)[0];
    let text = line.text.trim(), w = line.w;
    if (text.length > 50) { const cut = text.lastIndexOf(' ', 50) > 20 ? text.lastIndexOf(' ', 50) : 50; w = line.w * cut / text.length; text = text.slice(0, cut); }
    if (text.replace(/\s/g, '').length >= 3) out.push({ text, rect: { x: line.x - 1, y: line.top - 1, w: w + 2, h: line.bottom - line.top + 2 }, size: line.size, n: text.length, approx: !line.words?.length });
  }
  return out;
}

const cache = new Map();

/**
 * Texte natif : la largeur d'avance de la ligne (somme des largeurs des lettres, donnée par le PDF) est exacte.
 * Une police aux mêmes largeurs (la vraie, ou un équivalent « métrique » comme Carlito pour Calibri) donne 1 ;
 * l'écart est vite pénalisé. Une ligne justifiée peut être plus large (espaces étirés) : tolérance sur les espaces.
 * w72 : largeur d'avance du texte dessiné à 72 px.
 */
const ADV_FLOOR = 0.85; // une police aux largeurs différentes perd au plus 15 % de son score
function advFit(r, w72) {
  if (!r.adv || !r.size || !(w72 > 0)) return 1;
  const want = w72 * r.size / 72;
  let lr = Math.log(r.adv / want);
  if (lr > 0) lr = Math.max(0, lr - Math.log(1 + r.spaces * r.size * 0.35 / want));
  return Math.exp(-8 * Math.max(0, Math.abs(lr) - 0.01));
}

/**
 * Découpe l'image d'une ligne (texte natif, texte connu) en morceaux de texte connu : chaque espace est cherchée
 * sur l'image (colonne vide) près de sa position attendue ; seules les coupures sûres sont gardées, un morceau
 * peut donc contenir plusieurs mots. null si rien de sûr : la ligne est alors comparée entière.
 */
function splitWords(mask, text) {
  const W = mask.width, H = mask.height;
  if (!text.includes(' ')) return null;
  const d = mask.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const col = new Uint8Array(W);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4] < 128) col[x] = 1;
  const all = [];
  for (let x = 0, s = -1; x <= W; x++) {
    if (x < W && !col[x]) { if (s < 0) s = x; }
    else if (s >= 0) { all.push([s, x]); s = -1; }
  }
  // une espace est nettement plus large que les blancs entre lettres (en italique surtout, ceux-ci existent aussi)
  const med = all.map(g => g[1] - g[0]).sort((a, b) => a - b)[Math.floor(all.length / 2)] || 0;
  const gaps = all.filter(g => g[1] - g[0] >= Math.max(2, H * 0.06, med * 1.8));
  // position attendue de chaque espace (proportions d'une police ordinaire, ramenées à la largeur de l'image)
  const mctx = renderCanvas.getContext('2d', { willReadFrequently: true });
  mctx.font = '72px "APref LiberationSans", sans-serif';
  const total = mctx.measureText(text).width || 1, tol = 0.5 * W / text.length;
  const cuts = [];
  // l'estimation repart de la dernière espace trouvée : l'écart entre polices ne s'accumule pas le long de la ligne
  let xa = 0, ia = 0;
  for (let i = text.indexOf(' '); i >= 0; i = text.indexOf(' ', i + 1)) {
    const rest = mctx.measureText(text.slice(ia)).width || 1;
    const xe = xa + (W - xa) * (mctx.measureText(text.slice(ia, i)).width + mctx.measureText(' ').width / 2) / rest;
    let best = null, bd = tol;
    for (const g of gaps) { const dd = Math.abs((g[0] + g[1]) / 2 - xe); if (dd < bd) { bd = dd; best = g; } }
    if (best && !cuts.some(c => c.g === best)) { cuts.push({ i, g: best }); xa = best[1]; ia = i + 1; }
  }
  if (!cuts.length) return null;
  const out = [];
  let x0 = 0, t0 = 0;
  for (const c of [...cuts, { i: text.length, g: [W, W] }]) {
    const t = text.slice(t0, c.i).trim(), x1 = c.g[0];
    const signs = (t.match(/[\p{L}\p{N}]/gu) || []).length;
    // un morceau dont la largeur ne suit pas celle du texte attendu est écarté (coupure douteuse)
    const ratio = ((x1 - x0) / W) / (mctx.measureText(t).width / total);
    if (signs >= 3 && t.length <= 30 && CLEAN.test(t.replace(/ /g, '')) && x1 - x0 > 4 && Math.abs(Math.log(ratio)) < 0.35) {
      // recadrage en hauteur sur l'encre du morceau (l'image est déjà en noir et blanc)
      let y0 = H, y1 = -1;
      for (let y = 0; y < H; y++) for (let x = x0; x < x1; x++) if (d[(y * W + x) * 4] < 128) { if (y < y0) y0 = y; y1 = y; break; }
      if (y1 - y0 >= 3) {
        const scan = document.createElement('canvas'); scan.width = x1 - x0; scan.height = y1 - y0 + 1;
        scan.getContext('2d').drawImage(mask, x0, y0, x1 - x0, y1 - y0 + 1, 0, 0, x1 - x0, y1 - y0 + 1);
        out.push({ text: t, scan, n: signs });
      }
    }
    x0 = c.g[1]; t0 = c.i + 1;
  }
  return out.length ? out : null;
}

/**
 * Renvoie les polices les plus proches, de la meilleure à la moins bonne :
 * [{ name, std?, ref?, fontId?, css, kind, bold, italic, score }]  (score entre 0 et 1)
 */
export async function guessFont(page, block, { budgetMs = 2500 } = {}) {
  const imported = [...state.fonts.values()].filter(f => f.source === 'import').length;
  const key = (page.src ? page.src + '|' + page.index : page.id) + '|' + Math.round(block.x) + ',' + Math.round(block.top) + ',' + Math.round(block.w) + '|' + imported;
  if (cache.has(key)) return cache.get(key);
  try { await loadRefFonts(); } catch (e) { console.warn('Polices de référence indisponibles', e); }
  // images des mots, prêtes à comparer
  const refs = [], lineAdv = [], lineWords = [], lineScans = [];
  const addRef = (scan, text, n, extra = {}) => {
    const aspect = scan.width / scan.height, W = clamp(Math.round(GH * aspect), 6, extra.line ? 1100 : 700);
    const g = grid(scan, 0, 0, scan.width, scan.height, W, GH);
    // scan : les polices candidates seront dessinées à sa taille et seuillées comme lui (pas pour le texte natif, déjà net)
    refs.push({ text, aspect, W, H: extra.native ? 0 : scan.height, g: blur(g, W, GH), ink: inkSum(g), weight: Math.sqrt(n), k: extra.approx ? 2.5 : 3.5, ...extra });
  };
  for (const s of pickSamples(block)) {
    const scale = clamp(56 / Math.max(s.rect.h, 3), 2, 10);
    const scan = inkMask(await cropRaster(page, s.rect, scale));
    if (!scan) continue;
    if (s.line) {
      // texte natif : la ligne est découpée en mots là où l'image montre les espaces
      lineAdv.push({ adv: s.adv, size: s.size, spaces: s.spaces, text: s.text });
      lineScans.push({ scan, text: s.text, n: s.n });
      const ws = splitWords(scan, s.text);
      if (ws) lineWords.push(...ws);
    } else addRef(scan, s.text, s.n, { approx: s.approx });
  }
  // peu de mots (une date, une référence) : les lignes entières, plus sûres que deux ou trois mots courts
  if (lineWords.length < 3) for (const l of lineScans) addRef(l.scan, l.text, l.n, { line: true, native: true });
  const seenW = new Set();
  if (lineWords.length >= 3) for (const w of lineWords.sort((a, b) => b.n - a.n)) {
    if (seenW.has(w.text) || seenW.size >= 10) continue; seenW.add(w.text);
    addRef(w.scan, w.text, w.n, { native: true });
  }
  if (!refs.length) return [];
  const t0 = performance.now();
  const cands = await candidates();
  const wsum = refs.reduce((t, r) => t + r.weight, 0);
  // peu de lettres (une date, un numéro) : beaucoup de polices se ressemblent, une police de l'ordinateur
  // doit alors ressembler nettement plus que les polices courantes pour l'emporter
  const letters = refs.reduce((t, r) => t + (r.text.match(/\p{L}/gu) || []).length, 0);
  const margin = letters >= 20 ? 0.03 : 0.06;

  // 1) plafond de chaque police et style : les proportions des mots, sans rien dessiner
  //    (le score final multiplie ce facteur de proportions par la forme et l'épaisseur, toutes deux ≤ 1)
  const ctx = renderCanvas.getContext('2d', { willReadFrequently: true });
  const vars = [];
  let tick = performance.now();
  for (const c of cands) {
    for (const [vk, weight, style] of c.styles) {
      const css = `${style} ${weight} 72px "${c.css}", sans-serif`;
      ctx.font = css;
      let ub = 0;
      const ubs = refs.map(r => {
        const m = ctx.measureText(r.text);
        const lr = Math.abs(Math.log(((m.actualBoundingBoxLeft + m.actualBoundingBoxRight) / Math.max(1, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent)) / r.aspect));
        const u = lr < 0.45 ? Math.exp(-r.k * lr) * r.weight : 0;
        ub += u; return u;
      });
      // texte natif : largeur d'avance des lignes entières (voir advFit)
      let aw = 1;
      if (lineAdv.length) aw = ADV_FLOOR + (1 - ADV_FLOOR) * lineAdv.reduce((t, l) => t + advFit(l, ctx.measureText(l.text).width), 0) / lineAdv.length;
      if (ub > 0) vars.push({ c, vk, css, ub: ub * aw / wsum, ubs: ubs.map(u => u * aw), aw });
    }
    if (performance.now() - tick > 40) { await new Promise(r => setTimeout(r, 0)); tick = performance.now(); }
  }
  vars.sort((a, b) => b.ub - a.ub);

  // 2) comparaison détaillée, de la plus prometteuse à la moins prometteuse.
  //    Une police fournie ou importée ne compte que si elle approche la meilleure d'entre elles ;
  //    une police de l'ordinateur, que si elle les dépasse nettement (voir plus bas).
  const results = [];
  let bestRef = 0, bestSys = 0, partial = false;
  const need = kind => kind === 'sys' ? Math.max(bestSys, bestRef + margin) : bestRef - 0.015;
  const MIN = 12; // toujours comparées en entier : de quoi proposer d'autres polices ressemblantes
  for (const [i, v] of vars.entries()) {
    const full = i < MIN;
    if (!full && v.ub < bestRef - 0.015) break;            // plus aucune ne peut compter
    if (!full && v.ub < need(v.c.kind)) continue;
    if (performance.now() - tick > 30) {
      await new Promise(r => setTimeout(r, 0)); tick = performance.now();
      if (!full && tick - t0 > budgetMs) { partial = true; break; }
    }
    let tot = 0, rest = v.ub * wsum, dropped = false;
    for (const [j, r] of refs.entries()) {
      rest -= v.ubs[j];
      if (v.ubs[j]) {
        const ren = renderInk(r.text, v.css, r.H);
        if (ren) {
          const lr = Math.abs(Math.log(ren.aspect / r.aspect));
          const g = grid(ren.canvas, ren.sx, ren.sy, ren.sw, ren.sh, r.W, GH);
          const shape = Math.max(0, ncc(blur(g, r.W, GH), r.g));
          // le scan épaissit les traits (encre, flou, seuillage) : seul un écart net d'épaisseur est pénalisé
          const li = Math.log(inkSum(g) / Math.max(1, r.ink));
          const thick = Math.exp(-2.2 * Math.max(0, Math.abs(li + 0.1) - 0.15));
          tot += shape * Math.exp(-r.k * lr) * thick * v.aw * r.weight;
        }
      }
      // même parfaits, les mots restants ne suffiraient plus : inutile de continuer
      if (!full && (tot + rest) / wsum < need(v.c.kind)) { dropped = true; break; }
    }
    if (dropped) continue;
    const score = tot / wsum, c = v.c;
    results.push({ name: c.name, std: c.std, ref: c.ref ? c.ref.file : undefined, fontId: c.fontId, css: c.css, kind: c.kind, bold: v.vk.includes('b'), italic: v.vk.includes('i'), score });
    if (c.kind === 'sys') bestSys = Math.max(bestSys, score); else bestRef = Math.max(bestRef, score);
  }
  results.sort((a, b) => b.score - a.score);
  // une police de l'ordinateur ne l'emporte sur les polices fournies que si elle ressemble nettement plus
  if (results.length && results[0].kind === 'sys') {
    const alt = results.find(r => r.kind !== 'sys' && r.score >= results[0].score - margin);
    if (alt) { results.splice(results.indexOf(alt), 1); results.unshift(alt); }
  }
  // à ressemblance quasi égale, on préfère Arial / Times / Courier (rendu identique partout, fichier plus léger)
  if (results.length && !results[0].std) {
    const std = results.find(r => r.std && r.score >= results[0].score - 0.015);
    if (std) { results.splice(results.indexOf(std), 1); results.unshift(std); }
  }
  const seen = new Set(), out = [];
  for (const r of results) { if (seen.has(r.name)) continue; seen.add(r.name); out.push(r); if (out.length >= 5) break; }
  out.compared = cands.length;
  if (!partial) cache.set(key, out);
  return out;
}
export const MATCH_THRESHOLD = 0.3;
/**
 * La première proposition est-elle sûre ? Oui si elle ressemble assez (seuil), ou si elle reste nettement en tête
 * malgré un score faible (police très fine comme Courier New sur un scan flou : 0,19 contre 0,05 pour la suivante).
 */
export function confidentGuess(list) {
  const g = list?.[0];
  if (!g) return false;
  if (g.score >= MATCH_THRESHOLD) return true;
  const next = list.find(r => r.name !== g.name);
  return (g.score >= 0.1 && (!next || g.score >= 2.5 * next.score)) || (g.score >= 0.2 && g.score >= 1.5 * next.score);
}

/* ---------- police utilisable pour une proposition ---------- */
const bundled = new Map();
/**
 * Police à utiliser pour une proposition : police PDF standard (Arial, Times, Courier), police importée,
 * sinon la vraie police si elle est installée (Windows), sinon son équivalent libre fourni avec l'application.
 */
export async function fontIdForGuess(g) {
  if (g.std) return g.std;
  if (g.fontId && state.fonts.has(g.fontId)) return g.fontId;
  const ref = REF.find(r => r.name === g.name);
  if (ref && systemFontsSupported() && await systemFontsGranted()) {
    try {
      const names = [ref.name, ...(ref.aka || [])].map(n => n.toLowerCase());
      const hit = (await listSystemFonts()).find(f => names.includes(f.name.toLowerCase()));
      if (hit) return await loadSystemFamily(hit.name);
    } catch { /* équivalent libre */ }
  }
  if (!ref) return loadSystemFamily(g.name);
  if (bundled.has(ref.file)) return bundled.get(ref.file);
  const variants = {};
  await Promise.all(VARIANTS.map(async ([vk]) => { variants[vk] = new Uint8Array(await (await fetch(refUrl(ref, vk))).arrayBuffer()); }));
  const id = await registerFontFamily(refLabel(ref), variants, 'bundled');
  bundled.set(ref.file, id);
  return id;
}

