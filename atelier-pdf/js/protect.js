// Protéger un PDF par un mot de passe : chiffrement AES-256 du standard PDF 2.0 (révision 6),
// lisible par Adobe Reader, les navigateurs, Aperçu… Les calculs de chiffrement sont faits par
// l'appareil lui-même (WebCrypto) : aucune bibliothèque, aucune connexion.
import { state, h, emit, toast, PDFLib } from './core.js';
import { modal } from './ui.js';

const { PDFDocument, PDFName, PDFDict, PDFArray, PDFString, PDFHexString, PDFRawStream, PDFRef } = PDFLib;
const subtle = globalThis.crypto?.subtle;
export const canProtect = () => !!subtle;

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const random = n => crypto.getRandomValues(new Uint8Array(n));
const sha = async (bits, data) => new Uint8Array(await subtle.digest('SHA-' + bits, data));
const aesKey = raw => subtle.importKey('raw', raw, 'AES-CBC', false, ['encrypt']);
const cbc = async (key, iv, data) => new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv }, key, data));
/** AES-CBC sans complément : WebCrypto ajoute toujours un bloc final, qu'on retire. */
const cbcRaw = async (raw, iv, data) => (await cbc(await aesKey(raw), iv, data)).slice(0, data.length);
const ZERO = new Uint8Array(16);

/** Algorithme 2.B de la norme ISO 32000-2 : empreinte renforcée du mot de passe. */
async function hash2B(pwd, salt, udata = new Uint8Array(0)) {
  let K = await sha(256, concat(pwd, salt, udata));
  for (let i = 0; ; i++) {
    const one = concat(pwd, K, udata), K1 = new Uint8Array(one.length * 64);
    for (let k = 0; k < 64; k++) K1.set(one, k * one.length);
    const E = await cbcRaw(K.slice(0, 16), K.slice(16, 32), K1);
    let mod = 0; for (let k = 0; k < 16; k++) mod += E[k]; // 256 ≡ 1 (mod 3) : la somme des octets suffit
    K = await sha([256, 384, 512][mod % 3], E);
    if (i >= 63 && E[E.length - 1] <= i - 31) break;
  }
  return K.slice(0, 32);
}
const passwordBytes = p => new TextEncoder().encode(p.normalize('NFKC')).slice(0, 127);

/** Renvoie le même PDF, chiffré : il faudra le mot de passe pour l'ouvrir. */
export async function encryptPdf(bytes, password) {
  if (!subtle) throw new Error('le chiffrement n\'est pas disponible sur cet appareil');
  if (!password) throw new Error('mot de passe vide');
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const ctx = doc.context, pwd = passwordBytes(password), fileKey = random(32), key = await aesKey(fileKey);
  const seal = async data => { const iv = random(16); return concat(iv, await cbc(key, iv, data)); };
  const hex = b => PDFHexString.of([...b].map(x => x.toString(16).padStart(2, '0')).join(''));

  // 1. textes et contenus : tout est chiffré, sauf les signatures numériques (exigé par la norme)
  const sealValue = async v => {
    if (v instanceof PDFString || v instanceof PDFHexString) return hex(await seal(v.asBytes()));
    if (v instanceof PDFDict) { await sealDict(v); return v; }
    if (v instanceof PDFArray) { for (let i = 0; i < v.size(); i++) { const x = v.get(i); if (!(x instanceof PDFRef)) v.set(i, await sealValue(x)); } return v; }
    return v;
  };
  const sealDict = async d => {
    const signed = d.has(PDFName.of('ByteRange'));
    for (const [k, v] of d.entries()) if (!(v instanceof PDFRef) && !(signed && k === PDFName.of('Contents'))) d.set(k, await sealValue(v));
  };
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      await sealDict(obj.dict);
      const body = await seal(obj.contents);
      ctx.assign(ref, PDFRawStream.of(obj.dict, body));
    } else {
      const v = await sealValue(obj);
      if (v !== obj) ctx.assign(ref, v);
    }
  }

  // 2. le mot de passe ouvre la clé du fichier (algorithmes 8, 9 et 10 de la norme)
  const uv = random(8), uk = random(8), ov = random(8), ok = random(8), P = -4; // tout est permis une fois ouvert
  const U = concat(await hash2B(pwd, uv), uv, uk);
  const UE = await cbcRaw(await hash2B(pwd, uk), ZERO, fileKey);
  const O = concat(await hash2B(pwd, ov, U), ov, ok);
  const OE = await cbcRaw(await hash2B(pwd, ok, U), ZERO, fileKey);
  const perms = concat(new Uint8Array([P & 255, (P >> 8) & 255, (P >> 16) & 255, (P >> 24) & 255, 255, 255, 255, 255]), new TextEncoder().encode('Tadb'), random(4));
  const Perms = await cbcRaw(fileKey, ZERO, perms);
  const enc = ctx.obj({ Filter: 'Standard', V: 5, R: 6, Length: 256, P, EncryptMetadata: true,
    CF: { StdCF: { CFM: 'AESV3', AuthEvent: 'DocOpen', Length: 32 } }, StmF: 'StdCF', StrF: 'StdCF' });
  for (const [k, v] of Object.entries({ U, UE, O, OE, Perms })) enc.set(PDFName.of(k), hex(v));
  ctx.trailerInfo.Encrypt = ctx.register(enc);
  ctx.trailerInfo.ID = ctx.obj([hex(random(16)), hex(random(16))]);
  doc.catalog.set(PDFName.of('Extensions'), ctx.obj({ ADBE: { BaseVersion: '1.7', ExtensionLevel: 8 } }));
  return doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
}

/** À appeler juste avant d'écrire ou d'envoyer un PDF : le protège si le document a un mot de passe. */
export const sealed = async bytes => (state.password ? encryptPdf(bytes, state.password) : bytes);

/**
 * PDF ouvert avec son mot de passe : version déchiffrée, gardée en mémoire seulement, pour que le texte
 * et les champs restent modifiables. Renvoie null si l'auteur interdit la modification, ou en cas de doute.
 */
export async function unlockedBytes(pdf) {
  try {
    const perms = await pdf.getPermissions();
    if (perms && ![...perms].includes(0x08)) return null; // modification du contenu non autorisée
    // pdf.js garde le chiffrement quand il réécrit un seul fichier ; assemblé avec une page blanche, il l'enlève
    const blank = await PDFDocument.create(); blank.addPage([10, 10]);
    const out = await pdf.extractPages([{ document: null }, { document: await blank.save() }]);
    if (!out?.length) return null;
    const doc = await PDFDocument.load(out, { updateMetadata: false });
    if (doc.getPageCount() !== pdf.numPages + 1) return null;
    doc.removePage(pdf.numPages);
    return await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
  } catch (e) { console.warn('Déchiffrement', e); return null; }
}

/* ------------------------------------------------ données gardées sur l'appareil (récupération) */
const dataKey = async (password, salt) => subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 310000 },
  await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
/** Coffre lié à un mot de passe : { salt, lock(octets), unlock(octets) }. */
export async function vault(password, salt = random(16)) {
  const key = await dataKey(password, salt);
  return { salt,
    lock: async data => { const iv = random(12); return concat(iv, new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, data))); },
    unlock: async data => new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: data.slice(0, 12) }, key, data.slice(12))) };
}

/* ------------------------------------------------ fenêtre « Protéger par un mot de passe » */
export function openProtectDialog() {
  if (!canProtect()) return toast('La protection par mot de passe n\'est pas disponible dans ce navigateur.', { error: true });
  const has = !!state.password;
  const mk = (label, auto) => h('input', { class: 'input', type: 'password', autocomplete: 'new-password', 'aria-label': label, autofocus: auto, style: { width: '100%' } });
  const a = mk('Mot de passe', true), b = mk('Confirmer le mot de passe', false);
  const show = h('input', { type: 'checkbox', onchange: () => { a.type = b.type = show.checked ? 'text' : 'password'; } });
  const err = h('p', { class: 'error-text', role: 'alert', style: { margin: 0, minHeight: '1.3em' } });
  const go = h('button', { class: 'btn primary', type: 'submit', form: 'protectForm' }, has ? 'Changer le mot de passe' : 'Protéger');
  const form = h('form', { id: 'protectForm', class: 'protect-form', onsubmit: e => {
    e.preventDefault();
    if (a.value.length < 4) { err.textContent = 'Choisissez au moins 4 caractères (12 ou plus pour un document sensible).'; a.focus(); return; }
    if (a.value !== b.value) { err.textContent = 'Les deux mots de passe sont différents.'; b.focus(); return; }
    state.password = a.value; state.dirty = true;
    emit('history'); emit('protection'); m.close();
    toast('Mot de passe ajouté : il s\'appliquera quand vous enregistrerez ou partagerez le PDF.', { duration: 8000 });
  } },
  h('div', { class: 'field' }, h('label', {}, 'Mot de passe'), a),
  h('div', { class: 'field' }, h('label', {}, 'Confirmer le mot de passe'), b),
  h('label', { class: 'check-row' }, show, 'Afficher le mot de passe'), err);
  const m = modal({ title: 'Protéger par un mot de passe', width: 480, body: [
    h('p', { class: 'help', style: { margin: 0 } }, 'Le PDF enregistré ou partagé sera chiffré : il faudra ce mot de passe pour l\'ouvrir, dans n\'importe quel lecteur PDF.'),
    form,
    h('p', { class: 'help', style: { margin: 0 } }, h('b', {}, 'Notez bien ce mot de passe : '), 'il n\'est gardé nulle part. Oublié, il ne peut pas être retrouvé et le PDF ne s\'ouvrira plus.'),
  ], foot: [
    has ? h('button', { class: 'btn outline danger', type: 'button', onclick: () => {
      state.password = null; state.dirty = true; emit('history'); emit('protection'); m.close();
      toast('Protection retirée : enregistrez le PDF pour qu\'il s\'ouvre sans mot de passe.', { duration: 7000 });
    } }, 'Retirer la protection') : null,
    h('span', { class: 'grow' }), h('button', { class: 'btn outline', type: 'button', onclick: () => m.close() }, 'Annuler'), go].filter(Boolean) });
}
