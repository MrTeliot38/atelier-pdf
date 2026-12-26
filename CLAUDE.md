# Atelier PDF — instructions pour Claude Code

Ce fichier est lu au début de chaque session. Il résume tout ce qu'il faut savoir pour travailler sur le projet.

## Le projet et son auteur

- **Atelier PDF** : outil libre et gratuit pour retoucher, remplir, signer, annoter, réorganiser et scanner des PDF. Projet personnel de Kevin, partagé librement. Ce n'est **pas** un outil CFDT : aucune marque, aucun logo, aucune mention syndicale.
- Kevin n'est pas développeur de métier : **répondre en français**, simplement, sans jargon inutile. Donner le résultat et ce qu'il doit faire, pas le récit des étapes.
- Dépôt public : `MrTeliot38/atelier-pdf` (licence MIT). Version actuelle : voir `atelier-pdf/js/main.js` (`const VERSION`).

## Règles absolues

1. **La clé de signature Android ne va JAMAIS dans le dépôt**, ni sur GitHub sous quelque forme que ce soit (ni fichier, ni secret GitHub Actions, ni mot de passe dans un script ou un commit). Elle vit sur le PC de Kevin, dans `%USERPROFILE%\Documents\Cle-Atelier-PDF\`, hors du dépôt (voir « Construire et publier »). Vérifier `git status` avant chaque commit : aucun `.jks`, `.keystore`, `.p12`, mot de passe, APK signé ou installateur.
2. **Aucune connexion Internet** dans l'application. Seule exception : la recherche de mises à jour (page des versions GitHub), uniquement à la demande de la personne ou une fois par semaine si elle l'a choisi. Pas de statistiques, pas de police ou de script chargés depuis un CDN, pas de télémétrie. La politique de sécurité (CSP de `index.html`) interdit toute connexion extérieure et ne doit pas être assouplie (ni `unsafe-eval`, ni domaines externes).
3. **Webcam bloquée dans l'application Windows** (le scanner part de photos existantes). Aucune permission accordée par Electron.
4. **Commits** signés de l'identité `MrTeliot38 <MrTeliot38@users.noreply.github.com>`. Ne jamais publier l'adresse e-mail personnelle de Kevin (vérifier `git config user.email` dans le dépôt et le régler sur l'adresse noreply si besoin).
5. **Documents de test personnels** (certificats, courriers, scans de Kevin) : uniquement dans un dossier temporaire hors du dépôt, jamais commités ni publiés.
6. Toute police ou bibliothèque ajoutée doit être libre, embarquée dans `atelier-pdf/vendor/`, avec sa licence dans `vendor/licenses/` et sa version dans `vendor/VERSIONS.txt`.

## Structure du dépôt

| Dossier | Contenu |
|---|---|
| `atelier-pdf/` | L'application web (cœur commun). Modules ES sans outil de construction : on modifie les fichiers et c'est tout. |
| `atelier-pdf-desktop/` | Application Windows (Electron 44). `prepare.js` copie l'application web dans `app/`. |
| `atelier-pdf-android/` | Application Android (Capacitor 8). `prepare.js` copie l'application web dans `www/`. Identifiant `fr.atelierpdf.app`. |
| `.github/workflows/android.yml` | Construit à chaque envoi sur `main` l'APK **non signé** (variante `github`) et le paquet Google Play `.aab` **non signé** (variante `play`), et les dépose sur la branche `builds`. |
| `.github/workflows/windows.yml` | « Installateur Windows » : construit sur une machine Windows de GitHub l'installateur NSIS (artefact, non signé tant que SignPath n'est pas configuré ; signé si lancé à la main avec « signer ») **et** le paquet Microsoft Store `.appx` (artefact, prêt à déposer dans Partner Center). Le nom du flux est le même que l'ancien `installateur.yml` de la branche `installateur-windows` : utiliser `gh run list --workflow windows.yml`. |
| `.github/workflows/pages.yml` | « Version web » : publie `atelier-pdf/` (sans `lancer-en-local.bat` ni `LISEZ-MOI.md`) sur GitHub Pages à chaque envoi sur `main` : https://mrteliot38.github.io/atelier-pdf/ (publiée le 2026-12-19 avec l'accord de Kevin). C'est la version **iPad/iPhone** : installée depuis Safari (« Sur l'écran d'accueil »), elle marche hors connexion grâce à `sw.js`. Ne pas oublier `CORE` et le nom de cache de `sw.js`, sinon les iPad ne reçoivent pas la nouvelle version. Le navigateur intégré de Claude refuse les service workers de sites distants : tester le hors ligne avec Chrome (Playwright). |

Branches : `main` (sources), `builds` (APK non signé + `apksigner.jar`, écrasée par le flux Android), `installateur-windows` (ancien moyen de transfert de l'installateur depuis le cloud ; inutile quand on construit sur le PC).

### Application web (`atelier-pdf/js/`)

- `main.js` : démarrage, `VERSION`. `core.js` : état global (`state`), événements (`on`), `registerFontFamily`, utilitaires `h()` / `toast()`.
- `viewer.js`, `tabs.js`, `pagesPanel.js`, `ui.js`, `ctxbar.js`, `inspector.js` (panneau de droite), `theme*.js`.
- `tools.js` : outils d'édition (Modifier le document, Remplir, Signer, Annoter, Caviarder…), dont `buildEditObject` et `fitOcrSize`.
- `textdetect.js`, `inpaint.js` (effacement du texte d'origine en reconstituant le fond), `pageimages.js`, `pageregions.js`, `formdetect.js`, `selectlayer.js`, `search.js`.
- Polices : `fontmatch.js` (reconnaissance sur image), `systemfonts.js` (polices installées), `fontnames.js` (lecture des noms dans les fichiers de police), `docfont.js` (polices du PDF).
- `scanner.js`, `scancore.js`, `scanworker.js` : scanner de documents. `print.js`, `export.js`, `compress.js`, `share.js`, `recents.js`, `docs.js`, `platform.js`.
- `organize.js` : grande vue « Organiser les pages » (la barre latérale passe en plein écran, `state.organizing`), menu ⋮ d'une page, extraction en PDF.
- `recovery.js` : copie locale (IndexedDB) du travail non enregistré, proposée au lancement suivant ; chiffrée si le document a un mot de passe. `protect.js` : mot de passe (AES-256, PDF 2.0, écrit sur WebCrypto) ; tout PDF qui sort de l'application doit passer par `sealed()`. `ocrlayer.js` : texte invisible des scans (balise `/AtelierOCR`, relue comme un texte de scan). `watermark.js` : filigrane (un objet par page).
- `pdfclean.js` : ce qui doit vraiment disparaître d'un PDF (`purge`, `replaceByImages` pour le caviardage) et ce qui doit survivre quand on le réassemble (signets, liens, titre, pièces jointes). Voir « Pièges connus ».
- `i18n.js` / `lang-en.js` : interface en anglais. Le code reste écrit en français ; tout **nouveau texte affiché** doit être ajouté à `lang-en.js` (le test `tests/langue.test.js` signale les oublis). Mot à double sens : attribut `data-en` ; contenu à ne pas traduire : `data-keep`.
- `updates.js` : fenêtre de mise à jour (Windows et Android seulement).
- Bibliothèques (`vendor/`) : pdf.js, pdf-lib, fontkit, tesseract.js (OCR français, hors ligne), JSZip, SortableJS.
- `sw.js` : service worker (mode hors ligne). Sa liste `CORE` doit contenir tout fichier ajouté à l'application ; son nom de cache `atelier-pdf-X.Y.Z` change à chaque version.

### Reconnaissance de police (`fontmatch.js`)

- `REF` : 23 familles fournies dans `vendor/fonts/ref/` (sous-ensembles TTF, 4 styles chacune), soit des clones libres de polices Microsoft (Arial→Liberation Sans, Times New Roman→Liberation Serif, Courier New→Liberation Mono, Verdana→DejaVu Sans, Tahoma→DejaVu Sans Condensed, Calibri→Carlito, Cambria→Caladea, Georgia→Gelasio, Segoe UI→Selawik, Century Gothic→TeX Gyre Adventor, Garamond→EB Garamond, Palatino→P052, Bookman→URW Bookman, Century Schoolbook→C059, Arial Narrow→Nimbus Sans Narrow, Comic Sans→Comic Neue, Franklin Gothic→Libre Franklin), soit des polices libres exactes (Open Sans, Roboto, Montserrat, Source Sans 3, Poppins, Raleway). Lato et Merriweather ont été retirées : elles faussaient les résultats Times/Calibri.
- Candidats = REF + polices importées + polices de l'ordinateur. Sur Windows, les polices que Chromium ne voit pas par leur nom (polices « cloud » d'Office comme Aptos, dans `%LOCALAPPDATA%\Microsoft\FontCache\*\CloudFonts`) sont chargées depuis leurs octets (`familyVariantBytes`).
- Recherche en 2 phases (borne de proportions sans dessin, puis score détaillé : corrélation des images floutées × proportion × pénalité d'épaisseur), avec élagage. Une police système doit battre les polices fournies d'une marge (0,03 ou 0,06 selon le nombre de lettres). Seuil `MATCH_THRESHOLD` = 0,3.
- **PDF texte** (« Modifier le document », « Remplir ») : d'abord la vraie police si elle est installée (`matchSystemFont`), puis le **nom** de la police du PDF (`refForPdfName` : « ABCDEF+Calibri-Bold » → Carlito, « ArialNarrow » → Nimbus Sans Narrow, « BookAntiqua » → P052…), sans comparer d'images. Comparaison d'images seulement pour un nom inconnu (« F1 », police absente) : les lignes sont découpées en morceaux de texte connu, chaque espace étant cherchée sur l'image près de sa position attendue (`splitWords`), et la largeur exacte des lignes donnée par le PDF favorise les polices aux mêmes largeurs (`advFit`, équivalents « métriques » comme Carlito/Calibri). Le gras/italique vu sur l'image n'est repris que si le nom ne dit rien du style.
- Les polices candidates sont dessinées à la taille du scan puis seuillées comme lui (traits d'épaisseur comparable). `confidentGuess` : une proposition sous le seuil est quand même retenue si elle est nettement en tête (×2,5 ; cas de Courier New, très fin, sur un scan).
- Banc d'essai (hors dépôt, scripts dans `%USERPROFILE%\Documents\Projets\banc-polices-atelier-pdf\`) : PDF de synthèse texte / texte au nom de police effacé / scan, 30 polices × normal, gras, italique, avec et sans polices de l'ordinateur. Mesures du 2026-12-21 (bonne famille, sans / avec polices de l'ordinateur) : PDF texte 65 → 100 % / 89 → 100 % ; nom effacé 49 → 86 % / 44 → 73 % ; scans 81 → 83 % / 72 → 73 % (quelques bascules restantes sur des quasi-égalités ≤ 0,03, surtout Comic Sans dont Comic Neue est un équivalent médiocre). Le refaire tourner avant toute modification de `fontmatch.js`.
- Taille du texte des scans : `fitOcrSize` (dans `tools.js`) recalcule la taille d'après la largeur de chaque ligne redessinée avec la police retenue (médiane pondérée ; garde-fou entre 0,7 et 1,4 fois la taille OCR).

### Windows (`atelier-pdf-desktop/`)

- `main.js` : processus principal. Bloque toute requête réseau sauf la vérification de mise à jour (`UPDATE_REPO = 'MrTeliot38/atelier-pdf'`, hôtes github.com uniquement), IPC limités (lecture des polices avec liste blanche de dossiers, écriture uniquement là où la personne a choisi), impression, partage par PowerShell.
- `preload.js` : API `window.atelierDesktop`. `build/afterPack.js` : icône, informations de version et « fuses » de sécurité.
- **L'installateur officiel est `build/installer.nsi`** (NSIS écrit à la main : installation sans droits administrateur, mode « mise à jour » si déjà installé). Ce n'est pas l'installateur d'electron-builder.

### Microsoft Store (en préparation)

- Même code que la version Windows, empaqueté en `.appx` par `electron-builder --win appx` (`npm run store`) ; c'est Microsoft qui signe le paquet publié (plus d'alerte antivirus/SmartScreen).
- `process.windowsStore` est vrai dans le paquet Store : la mise à jour intégrée y est **désactivée** (le Store s'en charge ; aucune connexion à internet), et le menu « Rechercher des mises à jour » disparaît.
- Produit réservé le 2026-11-27 sous le nom **« Atelier PDF Libre »** (« Atelier PDF » était déjà pris), Store ID `9NR70BZC2VD7`, à soumettre avant fin février 2027 sinon le nom est perdu. Identité (publique) dans `build.appx` de `package.json` : `MrTeliot38.AtelierPDFLibre`, `CN=C96CF856-EF4F-4977-A545-87D838867EC7`, éditeur affiché `MrTeliot38`. Le nom affiché du paquet doit rester « Atelier PDF Libre ». Logos du Store : `build/appx/`.
- Version du paquet = version de l'application + « .0 » (exigé par le Store).
- Version 1.14.3 publiée sur le Store le 2026-11-30 (https://apps.microsoft.com/detail/9NR70BZC2VD7) (prix gratuit, tous pays, PEGI 3, fiche en français, justification runFullTrust). Le 2026-12-23, la certification de la 1.14.5 (envoyée le 21) a été annulée à la demande de Kevin et remplacée par la 1.16.0, envoyée en certification le même jour. **À chaque nouvelle version** : récupérer l'artefact `Atelier-PDF-X.Y.Z-Store` du flux « Installateur Windows », puis dans Partner Center (produit 9NR70BZC2VD7) « Mettre à jour » la soumission, remplacer le paquet (glisser-déposer par Kevin, le navigateur intégré ne joint pas de fichiers), renseigner « What's new » et envoyer en certification (avec l'accord de Kevin).

### Android (`atelier-pdf-android/`)

- Code natif : `android/app/src/main/java/fr/atelierpdf/app/AtelierNativePlugin.java` (fichiers, partage, impression, lecteur par défaut, mise à jour intégrée `checkUpdate` / `installUpdate`) et `MainActivity.java`.
- Permissions : INTERNET (mise à jour uniquement), CAMERA, REQUEST_INSTALL_PACKAGES (installateur de mise à jour intégré). `targetSdk` 36. `versionCode` = majeur×10000 + mineur×100 + correctif, calculé depuis `package.json`.
- Mise à jour intégrée : lit `releases/latest` sur GitHub, prend le premier fichier `.apk`, vérifie son SHA-256 (empreinte GitHub `digest`, sinon ligne « APK : … » des notes de version).

## Changer de version (X.Y.Z)

Modifier **les 5 endroits**, avec le même numéro :
1. `atelier-pdf/js/main.js` : `const VERSION = 'X.Y.Z';`
2. `atelier-pdf/sw.js` : `const VERSION = 'atelier-pdf-X.Y.Z';`
3. `atelier-pdf-android/package.json` : `"version"`, puis `npm install --package-lock-only --ignore-scripts` dans ce dossier.
4. `atelier-pdf-desktop/package.json` : `"version"`, puis même commande dans ce dossier.
5. `atelier-pdf-desktop/build/installer.nsi` : `!define VERSION "X.Y.Z"`.

Correctif → Z+1 ; nouvelle fonction → Y+1.

## Tester

- **Web** : depuis `atelier-pdf/`, `python -m http.server 8080` (ou `lancer-en-local.bat`), puis http://localhost:8080/. Ouvrir `index.html` directement ne marche pas (modules ES).
- **Windows** : `cd atelier-pdf-desktop && npm install && npm start`.
- **Tests automatiques** : `cd tests && npm install && npm test` (Chrome requis ; documents fabriqués uniquement). Lancés aussi par GitHub (`.github/workflows/tests.yml`). À faire passer avant chaque publication. Pour la reconnaissance de police, vérifier sur des scans réels **et** sur des pages de synthèse (texte connu dans des polices connues) : il ne faut perdre aucune des polices déjà reconnues.

## Construire et publier une version

1. Changer de version (ci-dessus), commiter sur `main` avec un message court en français (« X.Y.Z : résumé »), pousser.
2. **APK** : attendre la fin du flux GitHub « APK Android » (`gh run watch` ou onglet Actions), puis récupérer `Atelier-PDF-X.Y.Z-non-signe.apk` et `apksigner.jar` sur la branche `builds` (par exemple `git fetch origin builds` puis `git show origin/builds:<fichier> > <fichier>` dans un dossier hors du dépôt). Signer (Java 17+) :
   La clé est sur le PC de Kevin, **hors du dépôt**, dans `%USERPROFILE%\Documents\Cle-Atelier-PDF\` : `atelier-pdf.jks` (alias `atelierpdf`) et `mot-de-passe.txt` (une seule ligne : le mot de passe, le même pour le fichier et la clé). Kevin autorise Claude Code à s'en servir pour signer. Toujours passer le mot de passe par `file:` pour qu'il n'apparaisse jamais dans une commande ni dans la conversation :
   ```
   set CLE=%USERPROFILE%\Documents\Cle-Atelier-PDF
   java -jar apksigner.jar sign --ks "%CLE%\atelier-pdf.jks" --ks-key-alias atelierpdf --ks-pass "file:%CLE%\mot-de-passe.txt" --out Atelier-PDF-X.Y.Z.apk Atelier-PDF-X.Y.Z-non-signe.apk
   java -jar apksigner.jar verify --print-certs Atelier-PDF-X.Y.Z.apk
   ```
   (Sous PowerShell : `$CLE="$env:USERPROFILE\Documents\Cle-Atelier-PDF"` et `"$CLE\atelier-pdf.jks"`, `"file:$CLE\mot-de-passe.txt"`.) Ne jamais afficher, copier, déplacer ni modifier ces fichiers, ni les copier dans le dépôt. Le certificat doit afficher l'empreinte SHA-256 `59:5E:EE:5A:F3:45:03:EF:89:88:AE:A4:90:DD:A3:17:7C:52:69:84:8B:0A:05:9B:DD:D2:6C:10:1D:AC:7E:D5`. Sinon, ne rien publier. Si le dossier est introuvable, demander à Kevin où est la clé.
3. **Installateur Windows** (sur le PC, NSIS installé : `winget install NSIS.NSIS`) :
   ```
   cd atelier-pdf-desktop
   npm install
   node prepare.js
   npx electron-builder --win dir --x64
   makensis build\installer.nsi
   ```
   Résultat : `dist\Atelier-PDF-Setup-X.Y.Z.exe` (environ 110 Mo). Le tester (installation par-dessus la version précédente, puis lancement).
4. **Release GitHub** (`gh` installé et connecté : `winget install GitHub.cli` puis `gh auth login`) :
   ```
   gh release create vX.Y.Z Atelier-PDF-X.Y.Z.apk dist\Atelier-PDF-Setup-X.Y.Z.exe --target main --title "Atelier PDF X.Y.Z" --notes-file notes.md
   ```
   Notes de version en français, sur ce modèle :
   ```
   ## Nouveautés            (ou « ## Correctif »)
   - **Fonction** : explication courte, pour un utilisateur non technicien

   ## Télécharger
   - **Android** : `Atelier-PDF-X.Y.Z.apk` (s'installe par-dessus la version précédente)
   - **Windows** : `Atelier-PDF-Setup-X.Y.Z.exe` (si Windows affiche « Windows a protégé votre ordinateur » : « Informations complémentaires » › « Exécuter quand même »)

   Aucun document n'est envoyé sur Internet : tout reste sur votre appareil.

   ## Empreintes SHA-256
   - APK : `<sha256 de l'APK signé>`
   - EXE : `<sha256 de l'installateur>`
   ```
   (Sous PowerShell : `Get-FileHash <fichier> -Algorithm SHA256`.) Les noms de fichiers doivent rester `Atelier-PDF-X.Y.Z.apk` et `Atelier-PDF-Setup-X.Y.Z.exe` : la mise à jour intégrée cherche le premier `.apk` / `.exe` de la dernière release.
5. Supprimer ensuite les APK, installateurs et `notes.md` restés hors du dépôt s'ils ne servent plus.

## Statut Google / Android

- Le nom de package `fr.atelierpdf.app` est **enregistré et validé** dans l'Android Developer Console (compte « distribution complète », vérification des développeurs Android imposée par Google à partir de 2026-2027), avec la clé ci-dessus. Ne jamais changer de clé ni de nom de package.
- Play Protect peut encore signaler l'APK comme suspect, surtout à cause de l'installateur de mise à jour intégré (REQUEST_INSTALL_PACKAGES).
- **Play Store : en préparation.** Compte Play Console « MrTeliot38 » (personnel, ID 8335701194732716105) payé ; statut déclaré « non professionnel » le 2026-12-17 (nom légal, pays et e-mail développeur affichés aux utilisateurs de l'UE, avec l'accord de Kevin). Identité, appareil et téléphone validés le 2026-12-17 (nom légal affiché « Kevin CARON »). Le 2026-12-22, Google a transféré `fr.atelierpdf.app` et la clé vers le compte Play. Application créée le même jour (ID Play Console `4972487342336598488`), protection automatique (vérification du programme d'installation) **désactivée** volontairement (pas de code Google ajouté, aucune connexion). Fiche, déclarations (PEGI 3, aucune donnée collectée, public 13 ans et +), contact public `mrteliot38@ikmail.com`, test fermé « Tests fermés - Alpha » (178 pays, liste « Test applis » de 14 testeurs) et paquet 1.14.6 (versionCode 11406) envoyés pour examen le 2026-12-22. **Signature d'application Play = la clé de Kevin** (59:5E…, transmise chiffrée à Google avec l'outil PEPK le 2026-12-22, à la place de la clé que Google avait générée par défaut) : versions GitHub et Play interchangeables. Le paquet 11406, importé avant ce changement, est inutilisable : la 1.14.7 (versionCode 11407) le remplace ; acceptée par Google et disponible pour les testeurs le 2026-12-22. La 1.16.0 (versionCode 11600) a été envoyée et acceptée le 2026-12-23 (la 1.15.0, publiée sur GitHub et le web, n'a été déposée dans aucun magasin). Fiche en anglais (en-US, « Atelier PDF: Edit & Sign ») envoyée pour examen le 2026-12-23 ; Kevin a choisi de ne signaler aucune image comme créée avec l'IA. Ensuite : test fermé obligatoire (12 testeurs pendant 14 jours), puis demande de publication.
- **Deux variantes Android** (`productFlavors` dans `android/app/build.gradle`) : `github` (APK publié sur GitHub, mise à jour intégrée, REQUEST_INSTALL_PACKAGES dans `src/github/AndroidManifest.xml`) et `play` (`.aab` pour Google Play, `BuildConfig.UPDATER = false` : pas de mise à jour intégrée, menu masqué via `AtelierNative.distribution()`). Le `.aab` se signe avec la même clé : `jarsigner -keystore "$CLE\atelier-pdf.jks" -storepass:file "$CLE\mot-de-passe.txt" -sigalg SHA256withRSA -digestalg SHA-256 -signedjar Atelier-PDF-X.Y.Z-play.aab Atelier-PDF-X.Y.Z-play-non-signe.aab atelierpdf`, puis vérifier l'empreinte avec `keytool -printcert -jarfile`.
- Politique de confidentialité : `CONFIDENTIALITE.md` (adresse demandée par Google). Fiche, captures (formulaire fictif), icône et bannière préparées dans `%USERPROFILE%\Downloads\Atelier PDF - Play Store\`.

## Idées proposées, non décidées (demander à Kevin avant de faire)

- Vérification automatique des mises à jour activée par défaut.
- Mode « Paragraphe » : conserver les retours à la ligne d'origine (aujourd'hui des lignes centrées, comme des horaires, fusionnent en un seul paragraphe).
- Signature de l'installateur Windows : SignPath Foundation a **refusé** le 2026-11-28 (manque de visibilité publique : étoiles, forks, articles, discussions) ; nouvelle demande possible quand le projet sera plus connu (README « Code signing policy » et modèles `.signpath/` déjà prêts). Solution retenue en attendant : la version Microsoft Store, signée par Microsoft. Repli payant : Certum Open Source (~69 €/an, au nom de Kevin, signature sur carte à puce). Azure Artifact Signing n'est pas ouvert aux particuliers en France.

## Pièges connus

- **Aucun fichier `.gz` dans `atelier-pdf/`** : la construction Android le décompresse et enlève « .gz » de son nom, l'application ne le trouve plus. La lecture des scans (OCR) était ainsi bloquée sur Android jusqu'à la 1.14.7. `tests/coherence.test.js` le vérifie.
- **pdf-lib ne supprime rien** : une page retirée (`removePage`) ou copiée avec un lien vers une autre page laisse l'ancien contenu caché dans le fichier. Jusqu'à la 1.16.0, le texte caviardé (depuis la 1.8.0) et certaines pages supprimées ou extraites restaient ainsi récupérables. Tout PDF réassemblé doit passer par `detachLinks` avant la copie, puis `relinkPage` et `purge`. Vérifié par `tests/confidentialite.test.js`, qui fouille le fichier et pas seulement le texte affiché.
- Polices standard des PDF : alphabet d'Europe de l'Ouest seulement. Au-delà (Ł, cyrillique, grec, →), `usesWide` passe à Liberation Sans (`vendor/pdfjs/standard_fonts`). Toujours enregistrer avec `updateFieldAppearances: false`, sinon pdf-lib refuse d'enregistrer ces caractères dans un formulaire.
- Photos : les lecteurs PDF ignorent le sens (EXIF) noté dans un JPEG. `addImageAsset` les redresse et retire leurs informations cachées (position GPS).
- **Gestes tactiles** : un élément redessiné pendant qu'un doigt le touche ne transmet plus ses événements à la page. C'était la cause de la signature « figée » au zoom (jusqu'à la 1.15.0). Un geste à un doigt (`track`, `waitTap` dans `tools.js`) doit s'abandonner sur `pinch-start`. Vérifié par `tests/tactile.test.js`.
- Oublier un fichier dans la liste `CORE` de `sw.js` : l'application web installée ne fonctionne plus hors ligne.
- Oublier de changer le nom de cache de `sw.js` : les personnes ne reçoivent pas la nouvelle version web.
- iPad/iPhone : l'icône de l'écran d'accueil a sa propre mémoire, séparée de Safari. Il faut l'ouvrir une fois **depuis l'icône**, avec le réseau, et attendre environ une minute que `sw.js` ait tout mis en cache ; sinon elle ne s'ouvre pas en mode avion (vérifié sur l'iPad de Kevin le 2026-12-19).
- `electron-builder --win nsis` produit un autre installateur que le nôtre : toujours utiliser `build\installer.nsi`.
- Polices ajoutées à la reconnaissance : chaque nouvelle famille peut « voler » des résultats aux autres. Vérifier sur l'ensemble des tests avant de garder.
- `build/installer.nsi` et `installer.nsh` doivent garder leur **marque UTF-8 (BOM)** : sans elle, NSIS lit les accents de travers et Windows enregistre un chemin de désinstallateur introuvable (« DÃ©sinstaller »). Corrigé après la 1.14.3 : les personnes qui ont la 1.14.3 ou avant récupèrent le bon chemin en mettant à jour.
