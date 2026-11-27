# TrackLab — Règles permanentes du projet

Ce fichier fixe les règles d'architecture, de sécurité et de design du projet. Elles s'appliquent à chaque modification, quelle que soit la version en cours.

## 1. Identité & stack

- **Produit :** Progressive Web App (PWA) mobile-first de suivi d'entraînement physique, conçue pour Android. Elle s'installe sur l'écran d'accueil et fonctionne **100 % hors ligne** (offline-first), en salle, sans réseau.
- **Stack :** React 18+, TypeScript strict (`strict: true`), Vite, `vite-plugin-pwa` (Workbox, stratégie `generateSW`), `dexie` (IndexedDB local) + `dexie-react-hooks`, `lucide-react`. Tests : Vitest + `fake-indexeddb`.
- **Environnement Windows ARM :** uniquement des dépendances JavaScript pures. Aucun binaire natif lourd (pas de `sharp`, `canvas`, `node-gyp`, `@swc/*`, Electron, etc.). Les seuls binaires tolérés sont ceux qu'impose Vite lui-même (esbuild / rollup, qui publient des builds `win32-arm64`).
- **Commandes :**
  - `npm run dev` : serveur de développement
  - `npm run typecheck` : vérification TypeScript
  - `npm test` : tests unitaires (Vitest)
  - `npm run build` : typecheck + build de production avec Service Worker
  - `npm run preview` : sert le build (seul mode où le Service Worker est actif)
- **Déploiement :** `dist/` est statique, avec des chemins relatifs (`base: './'`). Il se publie tel quel à la racine d'un domaine (Vercel, Cloudflare Pages) ou dans un sous-dossier (GitHub Pages). HTTPS obligatoire pour l'installation, le mode hors ligne et le Wake Lock.

## 2. Direction artistique (Apple / instrumentation Porsche)

- **Ergonomie à une main :**
  - Zones tactiles d'au moins `48px × 48px`, sans exception.
  - Navigation principale en bas d'écran, à portée de pouce. Les actions fréquentes vont dans la moitié basse.
  - Aucun `:hover` indispensable : tout retour visuel passe par `:active` ou par un état explicite.
- **Typographie :** pile système `-apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, sans-serif`. `font-variant-numeric: tabular-nums` est **obligatoire** sur tous les poids (kg), répétitions, chronomètres et pourcentages (classe `.num`, déjà héritée du `body`). Grands titres en lettrage légèrement négatif.
- **Palette OLED haute lisibilité** (tokens dans `src/index.css`, ne jamais coder une couleur en dur) :
  - fond principal `#000000`
  - cartes `#141416` avec bordure fine `1px solid rgba(255, 255, 255, 0.08)`
  - texte `#F5F5F7` (principal) / `#8E8E93` (secondaire)
  - accents (V5, instrumentation Porsche / titane) : `#E5E5EA` titane glacé pour les actions primaires (texte `#000000`), `#8E9BAE` bleu-gris acier pour les courbes, icônes et états secondaires, `#34C759` (série validée / PR), `#FF9500` (minuteur actif / alerte), `#FF3B30` (suppression / échec)
  - le bleu système `#007AFF` est proscrit
- **Retenue :** un panneau unique avec séparateurs fins plutôt qu'une pile de cartes. L'effet verre (`backdrop-filter`) est réservé aux couches qui se superposent au contenu (barre d'onglets). Pas d'icône, de chiffre ou de couleur décorative.
- **Navigation (V5) :** pilule flottante « Liquid Glass » centrée (`.glass` : `rgba(28, 28, 30, 0.72)`, `blur(24px) saturate(180%)`, bordure spéculaire `rgba(255, 255, 255, 0.14)`), indicateur interne glissant, libellés monochromes. Au défilement vers le bas elle se **minimise** (onglet actif seul, 56 px) sans jamais disparaître (HIG `tab-bars.md`), et revient au moindre défilement vers le haut, en haut et en bas de page. Repli opaque avec Reduce Transparency / Increase Contrast, sans mouvement avec Reduce Motion.
- **Terminologie :** l'interface et les exports disent « Volume total » (jamais « tonnage », qui reste un nom interne de variable).
- **Zéro fioriture :** pas d'animations lentes (au plus 150 ms, retour tactile uniquement), pas de modales imbriquées pendant une séance active. Les confirmations destructrices se font en deux touches sur le même bouton, sans boîte de dialogue.
- **Terrain (V6) :** mode salle (Wake Lock `screen`, activé par défaut, ré-acquis au retour au premier plan) ; retour haptique bref à la validation d'une série (`vibrate(10)`), double sur un PR, si la vibration est activée ; états vides avec une action ; arrière-plans primaires en `#000000` pur.

## 3. Sécurité & garde-fous (« Jarvis bridé »)

- **Zéro OpenAI :** aucune dépendance, SDK, endpoint ou référence à OpenAI dans le code, la config ou les dépendances.
- **Souveraineté locale :** toutes les données restent dans IndexedDB, sur l'appareil. Aucun appel réseau vers un serveur de données, à une seule exception, décidée par l'utilisateur en V7 (voir « Copilote IA » ci-dessous). La sauvegarde et la restauration passent uniquement par un export / import JSON manuel (`src/views/SettingsView.tsx`). L'app demande le stockage persistant (`navigator.storage.persist()`).
- **Sauvegarde (V6) :** export JSON `tracklab-backup-YYYY-MM-DD.json` au format 6, signé par une somme de contrôle (FNV-1a sur le JSON canonique, `src/utils/export.ts`) obligatoire et vérifiée à l'import à partir du format 6 ; les sauvegardes V1 à V5 restent importables. La date de dernière sauvegarde appartient à l'appareil (jamais écrasée par un import) ; rappel dans Réglages au-delà de 14 jours.
- **Exports CSV (V6) :** UTF-8 avec BOM écrit `'﻿'` (jamais en caractère littéral), séparateur `;`, virgule décimale, fins de ligne CRLF ; toute cellule texte commençant par `= + - @` est neutralisée (injection de formule).
- **Copilote en lecture seule (`src/copilot/`, V5) :**
  - Interdiction formelle d'importer dans `src/copilot/` les fonctions d'écriture ou de suppression de `src/db/database.ts`, ainsi que l'objet `db` ou `dexie` lui-même. Seules les fonctions de lecture préfixées `get*` sont autorisées.
  - Toutes les données exposées au copilote sont typées `Readonly<...>` et gelées (`Object.freeze`).
  - Le copilote ne fait que **proposer** (`requiresHumanApproval: true`). Toute modification de programme ou suppression de donnée exige une validation manuelle dans l'UI.
  - `src/copilot/analyzer.ts` (V5) ne lit **que** `readonly-adapter.ts` (jamais `src/db/`), n'écrit rien et ne fait aucun appel réseau : moteur local et déterministe (surcharge progressive, stagnation, alerte de fatigue > 80 %). L'endpoint externe (`COPILOT_ENGINE.remoteEndpoint`) est désactivé par défaut.
  - Une suggestion ne modifie la séance qu'après un clic sur « Appliquer » (pré-remplissage des séries non validées via `planSuggestion`) ; « Ignorer » la masque pour la séance.
  - Interface (V7.1) : bouton flottant Liquid Glass 52 px en bas à droite (`CopilotDock.tsx`), rangé en languette au défilement vers le bas (zone de toucher ≥ 48 px). Au toucher, un point lumineux apparaît en haut au centre (`env(safe-area-inset-top) + 12px`, indépendant de toute caméra ou Dynamic Island) et s'étire en barre Liquid Glass (courbe `cubic-bezier(0.22, 1, 0.36, 1)`, liseré titane, pulsation pendant la dictée), carte d'alertes et d'aperçu en dessous ; rien de tout cela avec Reduce Motion.
  - Saisie en langage naturel : parseur **local** `src/copilot/nlParser.ts` (« 3x10 développé couché 75kg », plusieurs exercices, « hier »), toujours disponible hors ligne.
- **Copilote IA Google Gemini (V7, opt-in) :**
  - Seul `src/copilot/gemini-parser.ts` peut accéder au réseau, et uniquement à `https://generativelanguage.googleapis.com` (API REST officielle, JSON structuré). Aucun autre fichier de l'app ne fait d'appel réseau (vérifié par les tests).
  - Actif seulement si l'utilisateur a enregistré **sa propre clé** Google AI Studio dans Réglages. Clé stockée uniquement dans le `localStorage` de l'appareil (`src/geminiConfig.ts`) : jamais dans le code, jamais dans IndexedDB, donc jamais dans les sauvegardes. Elle part dans l'en-tête `x-goog-api-key`, jamais dans l'URL.
  - Données envoyées : la phrase saisie et la liste des exercices (identifiant, nom, modalité, synonymes). Ni historique, ni poids de corps, ni autre donnée.
  - Gemini ne renvoie que des propositions (`ParsedWorkoutAction[]`) validées et bornées ; rien n'est écrit avant « Valider et enregistrer ». Hors ligne, sans clé ou en cas d'échec : parseur local, sans erreur bloquante.
- **Modèles en circuit (V7.1) :** un exercice peut « enchaîner » avec le suivant (`TemplateItem.circuit`) ; repos nul entre exercices enchaînés, repos du dernier en fin de tour. Le dernier exercice ne porte jamais de lien.
- **Carnet (V7) :** une séance passée se consigne sans chrono (`logPastWorkout`) ; ses séries sont validées et datées, le poids de corps retenu est la dernière mesure à cette date.
  - Un test (`src/__tests__/workout.test.ts`) vérifie ces imports et doit rester vert.

## 4. Architecture

```text
src/
├── main.tsx           Point d'entrée + enregistrement du Service Worker
├── pwa.ts             État du Service Worker (mode « prompt » : mise à jour appliquée à la demande)
├── App.tsx            Onglets bas (Séance / Anatomie / Progression / Historique / Réglages) + minuteur global
├── index.css          Tokens et composants visuels
├── types/workout.ts   Types stricts du domaine : 12 groupes musculaires, modalités weighted / bodyweight / timed, modèles de séances
├── db/database.ts     Schéma Dexie (v4 : + bodyMetrics, templates), requêtes (lecture `get*`, écriture), sync de la bibliothèque, export / import JSON
├── db/seed.ts         Bibliothèque initiale d'exercices (1er muscle = principal) + modèles salle / maison / extérieur
├── utils/metrics.ts   Fonctions pures (charge effective PDC + lest, volume, tonnage, formatage chrono / distance)
├── utils/muscleFatigue.ts  Moteur de fatigue (7 j glissants, récupération 72 h, 4 états, couleurs)
├── utils/progression.ts    1RM Epley, records personnels, séries par séance, moyenne glissante du poids
├── utils/export.ts         Sauvegarde JSON signée, exports CSV séances / biométrie, rappel de sauvegarde
├── components/        RestTimer, SetLoggerRow, ExercisePicker, MuscleMapSVG, ProgressChart (courbes SVG tactiles)
├── views/             WorkoutActiveView, AnatomyView, ProgressionView, HistoryView, SettingsView
├── copilot/           Adaptateur en lecture seule + moteur d'analyse local (analyzer.ts)
└── __tests__/         Tests unitaires
```

- Toute évolution du schéma IndexedDB passe par un nouveau `this.version(n)` dans `database.ts`, jamais par une modification de la version existante.
- Toute évolution du format d'export incrémente `EXPORT_SCHEMA_VERSION` et garde l'import des versions précédentes.
- Les calculs vont dans `src/utils/` sous forme de fonctions pures testées.
- Modalités (V4) : la charge effective d'un exercice `bodyweight` = poids de corps relevé à la validation de la série (sinon dernière mesure, sinon réglage par défaut) + lest. Un exercice `timed` ne compte jamais dans le tonnage en kg.

## 5. Feuille de route incrémentale

- **V1 :** MVP terrain : séance active, saisie rapide à une main, minuteur de repos, historique par exercice, export / import JSON.
- **V2 :** carte anatomique SVG face / dos cliquable + suivi de la fatigue musculaire.
- **V3 :** courbes de progression (1RM Brzycki / Epley, volume) + suivi du poids de corps.
- **V4 :** routines hybrides (poids du corps, lest, chronos corde à sauter / sprint) + modèles de séances.
- **V5 :** copilote d'analyse en lecture seule (surcharge progressive, détection de stagnation) avec validation humaine obligatoire.
- **V6 :** export CSV / JSON avancé, optimisation batterie OLED et finitions UX.

On ne commence une version qu'une fois la précédente stable et testée.

**État :** V1 à V7.1 livrées (v7.1.0). Reste à valider sur un vrai téléphone Android en HTTPS : installation, hors ligne, Wake Lock, vibration, bip, chronomètre écran éteint.
