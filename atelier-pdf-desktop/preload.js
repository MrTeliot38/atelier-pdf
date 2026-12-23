// Pont minimal et sûr entre la fenêtre et l'application
const { contextBridge, ipcRenderer, webUtils } = require('electron');
// version Microsoft Store : pas de mise à jour intégrée (le Store s'en charge)
const store = !!process.windowsStore;
const updates = store ? {} : {
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  updateOpenPage: () => ipcRenderer.invoke('update:open-page'),
  onUpdateProgress: cb => { const f = (_e, p) => cb(p); ipcRenderer.on('update:progress', f); return () => ipcRenderer.removeListener('update:progress', f); },
};
contextBridge.exposeInMainWorld('atelierDesktop', {
  platform: process.platform,
  store,
  ...updates,
  listFonts: () => ipcRenderer.invoke('fonts:list'),
  readFont: p => ipcRenderer.invoke('fonts:read', p),
  setDirty: d => ipcRenderer.send('dirty', !!d),
  setHasDoc: d => ipcRenderer.send('has-doc', !!d),
  recoverPath: p => ipcRenderer.invoke('recover-path', p),
  onDiscard: cb => ipcRenderer.on('discard', async () => { try { await cb(); } finally { ipcRenderer.send('discarded'); } }),
  newWindow: () => ipcRenderer.send('new-window'),
  openPaths: paths => ipcRenderer.send('open-paths', paths),
  onOpenFile: cb => { ipcRenderer.on('open-file', (_e, f) => cb(f)); ipcRenderer.send('renderer-ready'); },
  // chemin réel d'un fichier glissé ou choisi : on le signale pour que « Enregistrer » puisse le réécrire
  pathFor: file => { try { const p = webUtils.getPathForFile(file) || null; if (p) ipcRenderer.send('allow-path', p); return p; } catch { return null; } },
  save: (p, bytes) => ipcRenderer.invoke('file:save', p, bytes),
  setLang: l => ipcRenderer.send('lang:set', l),
  setTheme: t => ipcRenderer.send('theme:set', t),
  printers: () => ipcRenderer.invoke('print:printers'),
  printBegin: () => ipcRenderer.invoke('print:begin'),
  printSheet: (id, i, bytes) => ipcRenderer.invoke('print:sheet', id, i, bytes),
  printRun: (id, o) => ipcRenderer.invoke('print:run', id, o),
  printCancel: id => ipcRenderer.invoke('print:cancel', id),
  recentList: () => ipcRenderer.invoke('recent:list'),
  recentOpen: p => ipcRenderer.invoke('recent:open', p),
  recentRemove: p => ipcRenderer.invoke('recent:remove', p),
  recentClear: () => ipcRenderer.invoke('recent:clear'),
  saveAs: (name, bytes, current) => ipcRenderer.invoke('file:saveAs', name, bytes, current),
  saveMany: (files, current) => ipcRenderer.invoke('file:saveMany', files, current),
  reveal: p => ipcRenderer.invoke('file:reveal', p),
  sharePrepare: (name, bytes) => ipcRenderer.invoke('share:prepare', name, bytes),
  shareMail: (p, subject, body) => ipcRenderer.invoke('share:mail', p, subject, body),
  shareMailFallback: (p, subject, body) => ipcRenderer.invoke('share:mailFallback', p, subject, body),
  shareWhatsapp: p => ipcRenderer.invoke('share:whatsapp', p),
  copyFile: p => ipcRenderer.invoke('share:copy', p),
  defaultStatus: () => ipcRenderer.invoke('defaults:status'),
  openDefaultSettings: () => ipcRenderer.invoke('defaults:open'),
});
