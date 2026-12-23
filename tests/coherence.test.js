// Vérifications sans navigateur : oublis classiques avant une publication.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RACINE, APP } from './outils.js';
const lire = f => fs.readFileSync(path.join(RACINE, f), 'utf8');

test('sw.js : tous les modules sont disponibles hors connexion', () => {
  const sw = lire('atelier-pdf/sw.js'), liste = [...sw.slice(sw.indexOf('CORE'), sw.indexOf('];')).matchAll(/'([^']+)'/g)].map(m => m[1]);
  for (const f of fs.readdirSync(path.join(APP, 'js'))) assert.ok(liste.includes('js/' + f), `js/${f} manque dans CORE`);
  for (const f of liste) if (f !== './') assert.ok(fs.existsSync(path.join(APP, f)), `${f} n'existe pas`);
});
test('le même numéro de version partout', () => {
  const v = /VERSION = '([\d.]+)'/.exec(lire('atelier-pdf/js/main.js'))[1];
  assert.equal(/'atelier-pdf-([\d.]+)'/.exec(lire('atelier-pdf/sw.js'))[1], v);
  assert.equal(JSON.parse(lire('atelier-pdf-android/package.json')).version, v);
  assert.equal(JSON.parse(lire('atelier-pdf-desktop/package.json')).version, v);
  assert.equal(/!define VERSION "([\d.]+)"/.exec(lire('atelier-pdf-desktop/build/installer.nsi'))[1], v);
});
test('aucune connexion extérieure autorisée', () => {
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(lire('atelier-pdf/index.html'))[1];
  assert.doesNotMatch(csp, /https?:|unsafe-eval'(?<!wasm-unsafe-eval')|\*/);
});
test('aucun fichier .gz (renommé par la construction Android)', () => {
  assert.deepEqual(fs.readdirSync(APP, { recursive: true }).filter(f => f.endsWith('.gz')), []);
});
