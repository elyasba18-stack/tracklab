# TrackLab — Règles permanentes du projet

Ce fichier fixe les règles d'architecture, de sécurité et de design du projet. Elles s'appliquent à chaque modification, quelle que soit la version en cours.

## 1. Identité & stack

- **Produit :** Progressive Web App (PWA) mobile-first de suivi d'entraînement physique, conçue pour Android. Elle s'installe sur l'écran d'accueil et fonctionne **100 % hors ligne** (offline-first), en salle, sans réseau.
- **Stack :** React 18+, TypeScript strict (`strict: true`), Vite, `vite-plugin-pwa` (Workbox, stratégie `generateSW`), `dexie` (IndexedDB local) + `dexie-react-hooks`, `lucide-react`, `leaflet` (carte, V8, JavaScript pur). Tests : Vitest + `fake-indexeddb`.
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
- **Navigation (V8) :** pilule basse à 5 onglets exactement : Séance, Parcours, Anatomie, Progression, Carnet. Réglages devient un bouton rond Liquid Glass 48 px en haut à gauche (`env(safe-area-inset-top) + 12px`, `left: 16px`) ; quand Réglages est ouvert, aucun onglet n'est sélectionné.
- **Pilule (V5) :** pilule flottante « Liquid Glass » centrée (`.glass` : `rgba(28, 28, 30, 0.72)`, `blur(24px) saturate(180%)`, bordure spéculaire `rgba(255, 255, 255, 0.14)`), indicateur interne glissant, libellés monochromes. Au défilement vers le bas elle se **minimise** (onglet actif seul, 56 px) sans jamais disparaître (HIG `tab-bars.md`), et revient au moindre défilement vers le haut, en haut et en bas de page. Repli opaque avec Reduce Transparency / Increase Contrast, sans mouvement avec Reduce Motion.
- **Terminologie :** l'interface et les exports disent « Volume total » (jamais « tonnage », qui reste un nom interne de variable).
- **Zéro fioriture :** pas d'animations lentes (au plus 150 ms, retour tactile uniquement), pas de modales imbriquées pendant une séance active. Les confirmations destructrices se font en deux touches sur le même bouton, sans boîte de dialogue.
- **Mises à jour (V8.2) :** Service Worker en `registerType: 'prompt'` (jamais `skipWaiting` automatique). Nouveau déploiement détecté au retour au premier plan (au plus toutes les 5 min) et toutes les 30 min ; dès qu'il est prêt, pilule Liquid Glass « Nouvelle version disponible » en haut (sous le bouton Réglages, sous le copilote ouvert) avec « Actualiser » (`updateServiceWorker(true)`) et « Plus tard ». Réglages → À propos : « Vérifier les mises à jour » (`registration.update()`, `src/updateCheck.ts`) affiche « Vérification… », « Application déjà à jour », ou recharge aussitôt si une version est trouvée. Une mise à jour ne remplace que les fichiers de l'app : IndexedDB, le `localStorage` et les tuiles en cache ne sont jamais effacés (vérifié par les tests).
- **Terrain (V6) :** mode salle (Wake Lock `screen`, activé par défaut, ré-acquis au retour au premier plan) ; retour haptique bref à la validation d'une série (`vibrate(10)`), double sur un PR, si la vibration est activée ; états vides avec une action ; arrière-plans primaires en `#000000` pur.

## 3. Sécurité & garde-fous (« Jarvis bridé »)

- **Zéro OpenAI :** aucune dépendance, SDK, endpoint ou référence à OpenAI dans le code, la config ou les dépendances.
- **Souveraineté locale :** toutes les données restent dans IndexedDB, sur l'appareil. Aucun appel réseau vers un serveur de données, à une seule exception, décidée par l'utilisateur en V7 (voir « Copilote IA » ci-dessous). Les tuiles de carte (V8) ne transportent aucune donnée de l'app (voir « Parcours »). La sauvegarde et la restauration passent uniquement par un export / import JSON manuel (`src/views/SettingsView.tsx`). L'app demande le stockage persistant (`navigator.storage.persist()`).
- **Parcours & GPS (V8) :**
  - Fond de carte (`src/mapConfig.ts`, seul fichier autorisé à nommer un serveur de tuiles, vérifié par les tests) : CARTO Dark Matter exige désormais une clé gratuite ; sans clé, tuiles standard OpenStreetMap assombries en CSS (`.dark-map--filtered`). La clé CARTO facultative se saisit dans Réglages et reste dans le `localStorage` (jamais dans IndexedDB ni les sauvegardes). Attribution OpenStreetMap (et CARTO) obligatoire et visible. Le serveur de tuiles voit l'IP et la zone affichée, rien d'autre : ni trace GPS, ni séance. Cache Workbox des tuiles vues : `map-tiles-osm` (StaleWhileRevalidate, 7 j) et `map-tiles` (CARTO, CacheFirst, 30 j).
  - Les positions GPS (`watchPosition`, haute précision, filtrées : précision ≤ 30 m, pas ≥ 3 m, vitesse ≤ 12 m/s) et les parcours tracés restent dans IndexedDB (table `routes`).
  - Centrage (V8.1, V8.2.1) : à l'ouverture du Parcours, flux `watchPosition` (`enableHighAccuracy`, `maximumAge: 0`, `timeout: 15000`, nettoyé au démontage ; le suivi de course prend le relais pendant une course). La position affichée n'est remplacée que par un fix ≤ 50 m ou plus précis que le meilleur de la session (`shouldAcceptFix`) ; centrage unique au premier fix verrouillé. Point titane / acier pulsant, cercle de précision Leaflet (`L.circle`, rayon = `accuracy`), indicateur « GPS ±8 m » (titane) ou « Calibrage GPS (±1200 m)… » (ambre). La dernière position connue (une seule, sans historique) n'est gardée dans le `localStorage` (`src/lastPosition.ts`) que si sa précision est ≤ 50 m ; jamais dans IndexedDB ni les sauvegardes. Bouton flottant « Me recentrer » (48 px).
  - Écran (V8.1) : Wake Lock demandé au démarrage de la course (état affiché), bannière Liquid Glass « Gardez votre écran allumé… », Mode Poche : écran `#000000` quasi éteint, verrouillage tactile, déverrouillage par double-tap ou glissement vers le haut (Échap au clavier).
  - Télémétrie (V8.1) : chaque point validé garde `lat`, `lng`, `t`, `speedKmh`, `accuracy` (`SavedRoute.track`) ; le premier point après une pause est marqué `gap` (trajet de la pause ni compté ni tracé). À l'arrêt, la course est enregistrée aussitôt (Carnet + parcours) puis la synthèse s'affiche : distance, durée, allure, vitesse moyenne et de pointe (lissée), tracé coloré par rapport à la moyenne (vert ≥ 105 %, ambre, rouge < 70 % ou < 2 km/h), graphique vitesse / temps SVG avec les ralentissements ≥ 5 s (`src/utils/telemetry.ts`). RPE noté après coup ; « Supprimer cette course » retire séance, série et tracé.
  - Une course terminée s'enregistre dans le Carnet (`saveRun` : exercice `seed-run`, durée + distance, RPE facultatif) et dans les records chronométrés.
- **Sauvegarde (V6) :** export JSON `tracklab-backup-YYYY-MM-DD.json` (format 12 depuis V9.1 : + parcours, préférences d'exercice, télémétrie des courses, muscles ajustés en 3 niveaux et notes de bilan), signé par une somme de contrôle (FNV-1a sur le JSON canonique, `src/utils/export.ts`) obligatoire et vérifiée à l'import à partir du format 6 ; les sauvegardes V1 à V5 restent importables. La date de dernière sauvegarde appartient à l'appareil (jamais écrasée par un import) ; rappel dans Réglages au-delà de 14 jours.
- **Exports CSV (V6) :** UTF-8 avec BOM écrit `'﻿'` (jamais en caractère littéral), séparateur `;`, virgule décimale, fins de ligne CRLF ; toute cellule texte commençant par `= + - @` est neutralisée (injection de formule).
- **Copilote en lecture seule (`src/copilot/`, V5) :**
  - Interdiction formelle d'importer dans `src/copilot/` les fonctions d'écriture ou de suppression de `src/db/database.ts`, ainsi que l'objet `db` ou `dexie` lui-même. Seules les fonctions de lecture préfixées `get*` sont autorisées.
  - Toutes les données exposées au copilote sont typées `Readonly<...>` et gelées (`Object.freeze`).
  - Le copilote ne fait que **proposer** (`requiresHumanApproval: true`). Toute modification de programme ou suppression de donnée exige une validation manuelle dans l'UI.
  - `src/copilot/analyzer.ts` (V5) ne lit **que** `readonly-adapter.ts` (jamais `src/db/`), n'écrit rien et ne fait aucun appel réseau : moteur local et déterministe (surcharge progressive, stagnation, alerte de fatigue > 80 %). L'endpoint externe (`COPILOT_ENGINE.remoteEndpoint`) est désactivé par défaut.
  - Une suggestion ne modifie la séance qu'après un clic sur « Appliquer » (pré-remplissage des séries non validées via `planSuggestion`) ; « Ignorer » la masque pour la séance.
  - Interface (V7.1, V8.2.1) : barre supérieure et fond montés dans `<body>` par portail (`createPortal`), en `position: fixed` (z-index 9999), donc toujours en haut de l'écran visible quel que soit le défilement. Bouton flottant Liquid Glass 52 px en bas à droite (`CopilotDock.tsx`), rangé en languette au défilement vers le bas (zone de toucher ≥ 48 px). Au toucher, un point lumineux apparaît en haut au centre (`env(safe-area-inset-top) + 12px`, indépendant de toute caméra ou Dynamic Island) et s'étire en barre Liquid Glass (courbe `cubic-bezier(0.22, 1, 0.36, 1)`, liseré titane, pulsation pendant la dictée), carte d'alertes et d'aperçu en dessous ; rien de tout cela avec Reduce Motion.
  - Dictée (V8.1.1, `src/dictation.ts`) : le bouton d'invocation ouvre la barre ET lance la reconnaissance vocale (`fr-FR`, résultats provisoires) dans le même `onClick` (activation utilisateur exigée par Android / iOS). Liseré pulsant et micro animé pendant l'écoute, transcription écrite en direct dans le champ. Micro refusé, API absente ou rien entendu : repli silencieux sur le focus du champ texte, sans erreur ; après un refus, plus d'écoute automatique pendant la session. Le bouton micro coupe ou relance l'écoute ; fermer la barre l'arrête. La transcription n'est jamais exécutée seule : « Analyser » puis « Valider et enregistrer » restent obligatoires.
  - Saisie en langage naturel : parseur **local** `src/copilot/nlParser.ts` (« 3x10 développé couché 75kg », plusieurs exercices, « hier »), toujours disponible hors ligne.
  - Sensations & bilans (V9) : en plus des séries, le copilote reconnaît un bilan (`SessionReview`) : note de bilan synthétique, RPE estimé (mort / impossible → 9, dur → 8, fatigué → 7, facile / bonne énergie → 5), muscles en douleur / crampe / brûlure (`extraMuscles`) et notes techniques liées à un exercice nommé. Repli local hors ligne par mots-clés : `src/copilot/sensations.ts` (+ `understand.ts` qui sépare séries et sensations). L'aperçu montre la note (modifiable), le badge RPE (modifiable), les muscles ajoutés à la fatigue 72 h (décochables), les notes techniques (interrupteur) et la séance de rattachement : séance en cours ou créée par les séries, séance consignée par la même phrase, séance d'aujourd'hui, sinon au choix la dernière séance ou une nouvelle « Bilan du jour ». Rien n'est écrit avant « Valider et enregistrer », qui appelle `applySessionReview` (composant, jamais `src/copilot/`) : note ajoutée à celle de la séance, RPE, muscles ajoutés en secondaires aux exercices visés (sinon à tous ceux de la séance) via les ajustements V8.4, notes techniques complétées (` · `, 80 caractères). Une séance en cours qui porte un bilan n'est pas jetée à la fin ; le RPE estimé est gardé si aucun n'est choisi.
  - Bilan explicite (V9.1) : une phrase qui commence par « ressenti », « bilan », « sensations », « je me suis senti », « je me sens »… est toujours un bilan, même sans mot-clé d'effort, d'exercice ni chiffre (consigne Gemini et repli local, l'étiquette d'en-tête est retirée de la note). Avec une clé et du réseau, toute phrase passe d'abord par Gemini.
  - Séance sur mesure (V9.1, `create_workout`) : « crée / propose / prépare une séance … en ménageant … » est reconnu (Gemini ou `workoutRequest.ts`) en muscles visés, muscles à ménager, lieu et nombre d'exercices. `src/copilot/planner.ts` (lecture seule, via l'adaptateur) finalise sur l'appareil : exercices qui chargent les muscles visés (un principal par muscle visé si possible), jamais un muscle à ménager en principal ou secondaire (au plus stabilisateur), aucun muscle fatigué à ≥ 80 % en principal, une série de moins au-delà de 60 %, polyarticulaires d'abord (4 × 6-10, repos 120 s ; isolation 3 × 10-12, 75 s), charges reprises des derniers poids du Carnet (sinon « à définir »). Carte d'aperçu : « Démarrer cette séance » (séries pré-remplies, à valider, onglet Séance) ou « Enregistrer dans mes modèles » ; rien n'est écrit sans ce toucher.
  - Mode Question (V9) : une question (« Quels muscles sont encore fatigués ? », « Combien de séances cette semaine ? », « Mon dernier poids au rowing barre ? ») est reconnue (`questions.ts`, ou Gemini) puis répondue **sur l'appareil**, en lecture seule, par `src/copilot/answers.ts` à partir de `readonly-adapter.ts` (fatigue 72 h, séances, dernières séries, records, dernière séance, bilan de la semaine, poids de corps). Carte de réponse sous la barre, sans bouton d'enregistrement.
- **Copilote IA Google Gemini (V7, opt-in) :**
  - Seul `src/copilot/gemini-parser.ts` peut accéder au réseau, et uniquement à `https://generativelanguage.googleapis.com` (API REST officielle, JSON structuré). Aucun autre fichier de l'app ne fait d'appel réseau (vérifié par les tests).
  - Modèle (V9.1) : aucun nom de modèle figé dans le code. `GET /v1beta/models` (clé dans l'en-tête, jamais `?key=`) liste les modèles ; `pickFlashModels` retient les « flash » compatibles `generateContent` (variantes image / voix / temps réel écartées), version la plus haute d'abord, stable avant préversion, flash avant flash-lite. Liste gardée 24 h dans le `localStorage` (`geminiConfig.ts`, jamais IndexedDB) ; jusqu'à 3 modèles essayés par phrase (404, 429, 5xx : modèle suivant ; clé refusée : analyse locale). Réglages → Copilote IA : « Automatique (flash le plus récent) » ou un modèle détecté, et le modèle actif affiché. Réponse lue même dans un bloc Markdown (`extractJson`).
  - Actif seulement si l'utilisateur a enregistré **sa propre clé** Google AI Studio dans Réglages. Clé stockée uniquement dans le `localStorage` de l'appareil (`src/geminiConfig.ts`) : jamais dans le code, jamais dans IndexedDB, donc jamais dans les sauvegardes. Elle part dans l'en-tête `x-goog-api-key`, jamais dans l'URL.
  - Données envoyées : la phrase saisie et la liste des exercices (identifiant, nom, modalité, synonymes), plus la liste fixe des 12 groupes musculaires (V9). Ni historique, ni poids de corps, ni fatigue, ni autre donnée. En mode Question, Gemini ne fait que comprendre la question (intention, exercice, muscle) ; pour une séance sur mesure (V9.1), il ne fait que comprendre la demande et proposer des exercices du catalogue. Il ne voit jamais les données utilisées pour répondre ou pour ajuster la séance.
  - Gemini ne renvoie que des propositions (`ParsedWorkoutAction[]`, `review`, `question`) validées et bornées (muscles et intentions de listes fermées, exercices connus, RPE entier 1-10, note ≤ 280 caractères) ; rien n'est écrit avant « Valider et enregistrer ». Hors ligne, sans clé ou en cas d'échec : analyse locale complète, sans erreur bloquante.
- **Modèles en circuit (V7.1) :** un exercice peut « enchaîner » avec le suivant (`TemplateItem.circuit`) ; repos nul entre exercices enchaînés, repos du dernier en fin de tour. Le dernier exercice ne porte jamais de lien.
- **Carnet (V7) :** une séance passée se consigne sans chrono (`logPastWorkout`) ; ses séries sont validées et datées, le poids de corps retenu est la dernière mesure à cette date.
- **Note de bilan (V9) :** `Workout.sessionNote` (≤ 1000 caractères), écrite par le copilote après validation ou à la main ; aperçu d'une ligne sur chaque séance du Carnet (`noteExcerpt`), note complète dans le détail avec « Modifier la note » / « Ajouter une note de bilan » (`setWorkoutNote`, vide = supprimée). Conservée quand on modifie la séance.
- **Édition du Carnet (V8) :** toute séance terminée se modifie (`updatePastWorkout` : charges, lest, reps, temps, RPE, ajout ou suppression de séries) ou se supprime ; PR et fatigue sont recalculés à partir des séries, jamais stockés. Une séance en cours ne se modifie pas par ce biais.
- **Outils terrain (V8) :** exercices personnalisés (nom, lieu, muscles principal et secondaires reliés à la carte 72 h, modalité) ; note technique et repos propres à chaque exercice (table `exercisePrefs`) ; priorité du repos : exercice > modèle > réglage global (`effectiveRestSec`) ; calculateur de disques (barres 20 / 15 / EZ 10, disques 20 → 1,25 kg par côté) ; RPE de séance 1 à 10 en fin de séance ou de course.
- **Hiérarchie musculaire (V9.1) :** 3 niveaux (`src/utils/muscleRoles.ts`) : principal 100 %, secondaire 50 %, stabilisateur / préhension 22 % (`Exercise.muscleRoles`, `Workout.muscleOverrides[exerciseId]` en rôles ; `muscles` reste la liste ordonnée, principaux d'abord). Avant-bras en stabilisateur sur les tirages, soulevés de terre, shrugs et curls (secondaire au curl marteau, principal au curl poignets) ; capacité de fatigue des avant-bras calibrée pour qu'une séance dos / bras complète les place vers 45–55 % (vérifié par les tests). Feuille « = » : un toucher fait passer un muscle de non sollicité → stabilisateur → secondaire → principal → non sollicité, au moins un principal exigé. Migration Dexie v8 : les ajustements v8.4 (listes) deviennent des rôles ; import des formats 10-11 converti de même. Un muscle douloureux signalé dans un bilan compte au moins comme secondaire.
- **Muscles sollicités (V8.4) :** bibliothèque auditée (avant-bras sur tous les tirages et la préhension forte, mappings complétés ; 1er muscle = principal). Sur chaque exercice (séance active, détail et édition d'une séance du Carnet), un bouton discret « deux traits » (48 px, jamais d'engrenage) ouvre une feuille opaque `rgba(12, 12, 14, 0.98)` (`MuscleSheet.tsx`) : muscle principal + muscles secondaires / ressentis, en un toucher. « Appliquer à cette séance » enregistre `Workout.muscleOverrides[exerciseId]` (`setWorkoutExerciseMuscles`) : fatigue 72 h et bilan de la semaine en tiennent compte aussitôt. « Mémoriser aussi pour mes prochaines séances » change le défaut de l'exercice (`musclesCustomized`, jamais écrasé par la synchronisation de la bibliothèque) ; il vaut alors aussi pour les séances sans ajustement propre. Modifier une séance garde les ajustements des exercices toujours présents.
- **Cycle (V8, V8.3) :** bloc configurable (Force / Volume / Affûtage, 4 à 12 semaines) dans les réglages (`AppSettings.cycle`), bandeau « Semaine X/N » avec le bilan de la semaine (`src/utils/weekly.ts`) : séances, séries validées (vs semaine passée), progression des charges (médiane, par exercice à charge fait cette semaine, de l'écart entre son meilleur 1RM estimé et celui des 4 semaines précédentes) et muscle à travailler (le moins de séries, principal = 1, secondaire = 0,5 ; à égalité, le plus anciennement travaillé). Le volume en kg ne figure plus dans le bandeau ; il reste par exercice dans Performances.
  - Un test (`src/__tests__/workout.test.ts`) vérifie ces imports et doit rester vert.

## 4. Architecture

```text
src/
├── main.tsx           Point d'entrée + enregistrement du Service Worker
├── pwa.ts             État du Service Worker (mode « prompt » : mise à jour appliquée à la demande)
├── App.tsx            Onglets bas (Séance / Parcours / Anatomie / Progression / Carnet), bouton Réglages + minuteur global
├── runTracker.ts      Course GPS (watchPosition, Wake Lock, chrono, pause, vitesse par point)
├── lastPosition.ts    Dernière position connue (localStorage)
├── index.css          Tokens et composants visuels
├── types/workout.ts   Types stricts du domaine : 12 groupes musculaires, modalités weighted / bodyweight / timed, modèles de séances
├── db/database.ts     Schéma Dexie (v8 : + routes, exercisePrefs ; rôles musculaires), requêtes (lecture `get*`, écriture), sync de la bibliothèque, export / import JSON
├── db/seed.ts         Bibliothèque initiale d'exercices (1er muscle = principal) + modèles salle / maison / extérieur
├── utils/metrics.ts   Fonctions pures (charge effective PDC + lest, volume, tonnage, formatage chrono / distance)
├── utils/muscleFatigue.ts  Moteur de fatigue (7 j glissants, récupération 72 h, 4 états, couleurs)
├── utils/muscleRoles.ts    Hiérarchie musculaire à 3 niveaux (principal, secondaire, stabilisateur)
├── utils/progression.ts    1RM Epley, records personnels, séries par séance, moyenne glissante du poids
├── utils/export.ts         Sauvegarde JSON signée, exports CSV séances / biométrie, rappel de sauvegarde
├── utils/geo.ts            Haversine, distance d'un tracé, filtre GPS, allure / vitesse
├── utils/telemetry.ts      Vitesse lissée, bandes de rythme, ralentissements, synthèse de course
├── utils/plates.ts         Calculateur de disques par côté
├── utils/cycle.ts          Semaine de cycle, bilan hebdomadaire, priorité du repos
├── components/        RestTimer, SetLoggerRow, ExercisePicker, ExerciseCreator, PlateCalculator, DarkMap, SpeedChart, PocketMode, MuscleMapSVG, ProgressChart
├── views/             WorkoutActiveView, RouteView, AnatomyView, ProgressionView, HistoryView, SettingsView
├── copilot/           Adaptateur en lecture seule, analyse locale (analyzer.ts), saisie naturelle (nlParser, sensations, questions, workoutRequest, understand), réponses locales (answers.ts), séances sur mesure (planner.ts), Gemini (gemini-parser.ts)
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

- **V7 / V7.1 :** copilote Gemini opt-in, créateur de modèles, Carnet rétroactif, circuits, déploiement GitHub Pages.
- **V8 :** navigation à 5 onglets, Parcours (carte sombre, tracé, course GPS), outils terrain, édition du Carnet, records chronos et cycle.
- **V8.1 :** centrage GPS automatique, Mode Poche, télémétrie et synthèse de course (tracé coloré, vitesse / temps).
- **V8.1.1 :** écoute vocale lancée dès l'ouverture du copilote.
- **V8.2 :** mise à jour visible (pilule « Nouvelle version disponible ») et vérification manuelle dans Réglages.
- **V8.2.1 :** barre du copilote toujours à l'écran (portail), fix GPS haute fidélité avec cercle de précision.
- **V8.2.2 :** « Mode Poche OLED » renommé « Mode Poche ».
- **V8.3 :** bilan de la semaine (séries, progression des charges, muscle à travailler) à la place du volume en kg.
- **V8.4 :** avant-bras sur les tirages, réglage des muscles sollicités par exercice et par séance.
- **V9 :** copilote Sensations (note de bilan, RPE estimé, muscles douloureux, notes techniques), mode Question en lecture seule, note de bilan dans le Carnet.
- **V9.1 :** muscles à 3 niveaux (avant-bras en stabilisateur), modèle Gemini détecté automatiquement, bilans explicites, séances sur mesure, textes d'exemple neutres.

**État :** V1 à V9.1 livrées (v9.1.0). Reste à valider sur un vrai téléphone Android en HTTPS : installation, hors ligne, Wake Lock, vibration, bip, chronomètre écran éteint.
