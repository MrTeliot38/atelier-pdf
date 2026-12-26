// Ce qui diffère entre le navigateur, l'application Windows et l'application Android :
import { tr } from './i18n.js';
// enregistrer, partager, imprimer, recevoir des fichiers d'autres applications, bouton Retour.
const cap = window.Capacitor;
export const isAndroidApp = !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() && cap.getPlatform?.() === 'android');
export const isDesktopApp = !!window.atelierDesktop;
export const isTouch = matchMedia('(pointer: coarse)').matches;

let native = null;
if (isAndroidApp) {
  try { native = cap.registerPlugin ? cap.registerPlugin('AtelierNative') : cap.Plugins.AtelierNative; } catch { native = cap.Plugins?.AtelierNative; }
  document.documentElement.classList.add('is-android');
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
const mimeOf = name => /\.pdf$/i.test(name) ? 'application/pdf' : /\.zip$/i.test(name) ? 'application/zip' : /\.png$/i.test(name) ? 'image/png' : /\.jpe?g$/i.test(name) ? 'image/jpeg' : 'application/octet-stream';

/** Android : Android demande où enregistrer (Téléchargements, Drive…). Renvoie true si enregistré. */
export async function saveBlob(blob, name, { choose = false } = {}) {
  if (!native) return false;
  if (!blob || !blob.size) throw new Error('le document à enregistrer est vide');
  const args = { name, mime: blob.type || mimeOf(name), data: await blobToBase64(blob) };
  if (!args.data) throw new Error('le document n\'a pas pu être lu');
  let r = null;
  // par défaut : directement dans Téléchargements (écriture vérifiée) ; « Enregistrer sous » : Android demande où
  if (!choose) {
    try { r = await native.saveToDownloads(args); }
    catch (e) { if (!/ANCIEN_ANDROID/.test(e?.message || '')) throw e; }
  }
  if (!r) r = await native.saveAs(args);
  if (!(r && r.saved)) return false;
  const inDownloads = !choose && r.name || r.fallback;
  window.dispatchEvent(new CustomEvent('atelier-saved', { detail: { name: r.name || name, inDownloads: !!inDownloads, fallback: !!r.fallback } }));
  return true;
}
export const openDownloads = () => native?.openDownloads?.().catch(() => {});

export function canShareFiles() {
  if (native) return true;
  try { return !!navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }); }
  catch { return false; }
}
/** Ouvre le menu de partage de l'appareil (WhatsApp, e-mail, Drive…). */
export async function shareBlob(blob, name, title) {
  if (native) return native.share({ name, mime: blob.type || mimeOf(name), title: title || name, chooser: tr('Partager le document'), data: await blobToBase64(blob) });
  const file = new File([blob], name, { type: blob.type || mimeOf(name) });
  return navigator.share({ files: [file], title: title || name });
}
export async function printPdf(bytes, name) {
  return native.print({ name, data: await blobToBase64(new Blob([bytes], { type: 'application/pdf' })) });
}
export const canNativePrint = () => !!native;

/** Enregistrement terminé après un redémarrage de l'écran par Android (rare). */
export function onSaveDone(cb) { native?.addListener('saveDone', cb); }

/** Fichiers reçus d'autres applications (« Ouvrir avec », « Partager vers »). */
export function onIncomingFiles(cb, { loading = () => {}, failed = () => {} } = {}) {
  if (!native) return;
  const pull = async () => {
    try {
      const r = await native.getPendingFiles();
      loading(!!r?.reading);
      const all = r && r.files || [];
      if (all.some(f => f.error)) failed();
      const files = all.filter(f => !f.error).map(f => {
        const bin = atob(f.data), u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        return new File([u8], f.name, { type: f.mime });
      });
      if (files.length) cb(files);
    } catch (e) { console.error(e); }
  };
  native.addListener('filesPending', pull);
  native.addListener('filesLoading', pull);
  pull();
}

/** Bouton Retour d'Android : chaque écran s'y abonne ; le plus récent passe en premier. */
const backHandlers = [];
export function pushBack(fn) { backHandlers.push(fn); return () => { const i = backHandlers.lastIndexOf(fn); if (i >= 0) backHandlers.splice(i, 1); }; }
export function initBackButton(fallback) {
  if (!native) return;
  native.addListener('backButton', async () => {
    for (let i = backHandlers.length - 1; i >= 0; i--) if (await backHandlers[i]()) return;
    if (await fallback()) return;
    native.exitApp();
  });
}

/* ---------------- lecteur PDF par défaut (Android) ---------------- */
export const TEST_PDF_NAME = 'Atelier PDF - lecteur par defaut.pdf';
export async function defaultPdfStatus() {
  try { return await native.defaultPdfStatus(); } catch { return { isDefault: false, hasOther: false }; }
}
/** Réglages d'une application ; openByDefault : page « Ouvrir par défaut » (Android 12+). */
export const openAppSettings = (pkg, openByDefault = false) => native.openAppSettings({ package: pkg, openByDefault });
/** PDF d'essai des anciennes versions, resté dans Téléchargements. */
export const removeTestPdf = () => native?.removeTestPdf?.({ name: TEST_PDF_NAME }).catch(() => {});
