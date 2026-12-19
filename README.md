# Atelier PDF

Outil libre et gratuit pour retoucher, remplir, signer, annoter, réorganiser et scanner des PDF — sans rien envoyer sur Internet.

*Free and open-source PDF editor for Windows, Android and the web: edit text, fill in forms, sign, annotate, reorganise, merge, split and scan documents. Everything stays on your device.*

## Télécharger

Dernière version : **[page des versions](https://github.com/MrTeliot38/atelier-pdf/releases/latest)**

- **Windows** : `Atelier-PDF-Setup-x.y.z.exe` (installation sans droits administrateur, désinstallation par « Applications installées » de Windows)
- **Android** : `Atelier-PDF-x.y.z.apk`
- **iPad, iPhone, Mac, Linux, Chromebook** : la version web, **https://mrteliot38.github.io/atelier-pdf/**. Elle s'installe depuis le navigateur (sur iPad et iPhone : Safari › Partager › « Sur l'écran d'accueil ») et fonctionne ensuite **hors connexion**. Les documents restent sur l'appareil : rien n'est envoyé à GitHub.

## Ce que fait Atelier PDF

- **Modifier le document** : corriger un mot ou une phrase dans la police d'origine, déplacer, remplacer ou supprimer une image.
- **Remplir** les formulaires (champs PDF ou simples lignes), **signer**, **surligner**, **annoter** (flèches, formes, notes, tampons), **masquer** ou **caviarder** définitivement une information.
- **Pages** : réorganiser, pivoter, dupliquer, supprimer, ajouter des pages blanches, des images ou les pages d'un autre PDF ; **fusionner** plusieurs PDF ; **diviser** un PDF en plusieurs fichiers ; **numéroter** les pages.
- **Scanner** des documents avec l'appareil photo (Android) ou à partir de photos : redressement, recadrage et nettoyage automatiques.
- **Exporter** en images, **réduire** la taille, **imprimer** une partie des pages, **partager** par e-mail ou WhatsApp.
- Affichage page par page ou deux pages côte à côte, onglets pour plusieurs documents, mode sombre.

## Dossiers du dépôt

| Dossier | Contenu |
|---|---|
| `atelier-pdf/` | L'application web (installable depuis Chrome / Edge, fonctionne hors ligne). C'est le cœur commun à toutes les versions. |
| `atelier-pdf-desktop/` | La version Windows (Electron) et son installateur. |
| `atelier-pdf-android/` | La version Android (Capacitor) : scanner de documents, ouverture des PDF reçus, partage. |

## Construction

- **Android** : l'APK est construit automatiquement par GitHub (onglet **Actions**, flux « APK Android ») avec les outils officiels d'Android, à chaque modification. Le résultat, non signé, est déposé sur la branche `builds`, puis signé hors de GitHub avec la clé de l'application : cette clé n'est **jamais** déposée dans ce dépôt.
- **Windows** : l'installateur est construit automatiquement par GitHub (flux « Installateur Windows ») à partir de ce dépôt, sur les machines Windows de GitHub.

## Confidentialité

Les documents restent sur l'appareil : Atelier PDF n'envoie aucun document, aucune statistique et aucune donnée personnelle sur Internet.

La seule connexion possible est la **recherche de mises à jour** (versions Windows et Android) : elle interroge la page des versions de ce dépôt sur GitHub, uniquement quand la personne la demande, ou une fois par semaine si elle a activé cette option. Elle peut rester désactivée.

Les versions **Microsoft Store** (« Atelier PDF Libre ») et **Google Play** ne se connectent jamais à Internet : leurs mises à jour sont faites par le magasin d'applications. Aucune donnée n'est collectée ni transmise, par aucune version.

Politique de confidentialité complète : [CONFIDENTIALITE.md](CONFIDENTIALITE.md).

## Code signing policy

*Politique de signature du code — résumé en français : les versions Windows sont signées gratuitement par SignPath, avec un certificat de SignPath Foundation ; chaque signature est approuvée à la main par le responsable du projet, à partir d'une construction automatique de ce dépôt.*

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

- **Committers and reviewers**: [MrTeliot38](https://github.com/MrTeliot38) (sole maintainer; outside contributions are reviewed before merging)
- **Approvers**: [MrTeliot38](https://github.com/MrTeliot38)

Only binaries built by the project's GitHub Actions workflow from the source code in this repository are signed, and every signing request is approved manually.

**Privacy policy**: this program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it. The only network request it can make is the update check described above (a read-only request to the GitHub releases API of this repository), performed only on user request or, if the user enables it, once a week.

## Licence

[MIT](LICENSE). Les bibliothèques et polices incluses ont leurs propres licences libres, listées dans `atelier-pdf/vendor/licenses/` et `atelier-pdf/vendor/VERSIONS.txt`.
