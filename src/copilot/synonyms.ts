/**
 * Synonymes français des exercices de la bibliothèque (V7), partagés par le parseur
 * local et par le prompt Gemini. Données statiques, aucune dépendance.
 */
export const EXERCISE_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  'seed-bench-press': ['développé couché', 'dc', 'bench', 'bench press', 'couché barre'],
  'seed-chest-press': ['presse pectoraux', 'chest press', 'développé machine'],
  'seed-incline-db-press': ['développé incliné', 'incliné haltères', 'incline'],
  'seed-pec-deck': ['butterfly', 'pec deck', 'écarté machine'],
  'seed-cable-crossover': ['vis à vis', 'écarté poulie', 'crossover'],
  'seed-back-squat': ['squat', 'squat barre', 'back squat'],
  'seed-smith-squat': ['squat smith', 'smith'],
  'seed-leg-press': ['presse', 'presse à cuisses', 'leg press'],
  'seed-deadlift': ['soulevé de terre', 'sdt', 'deadlift'],
  'seed-romanian-deadlift': ['soulevé de terre roumain', 'sdt roumain', 'rdl'],
  'seed-overhead-press': ['développé militaire', 'militaire', 'ohp', 'overhead press'],
  'seed-shoulder-press-machine': ['développé épaules', 'presse épaules'],
  'seed-db-lateral-raise': ['élévations latérales', 'élévation latérale', 'latérales'],
  'seed-lat-pulldown': ['tirage vertical', 'tirage poitrine', 'lat pulldown'],
  'seed-seated-row': ['rowing assis', 'rowing machine'],
  'seed-cable-row': ['tirage horizontal', 'rowing poulie'],
  'seed-barbell-row': ['rowing barre', 'rowing buste penché'],
  'seed-pull-up': ['tractions', 'traction', 'tractions lestées', 'pull up', 'pull-up'],
  'seed-dip': ['dips', 'dip', 'dips lestés'],
  'seed-push-up': ['pompes', 'pompe', 'push up'],
  'seed-diamond-push-up': ['pompes diamant'],
  'seed-db-curl': ['curl', 'curl haltères', 'curl biceps'],
  'seed-hammer-curl': ['curl marteau', 'hammer curl'],
  'seed-triceps-pushdown': ['extension triceps poulie', 'pushdown', 'triceps poulie'],
  'seed-plank': ['gainage', 'planche', 'plank'],
  'seed-side-plank': ['gainage latéral', 'planche latérale'],
  'seed-jump-rope': ['corde à sauter', 'corde', 'jump rope'],
  'seed-sprint': ['sprint', 'sprints', 'course rapide'],
  'seed-treadmill': ['tapis', 'tapis de course', 'course'],
  'seed-rower': ['rameur', 'aviron'],
  'seed-bike': ['vélo', 'velo', 'vélo d appartement'],
  'seed-burpee': ['burpees', 'burpee'],
  'seed-crunch': ['crunchs', 'crunch', 'abdos'],
  'seed-hanging-leg-raise': ['relevés de jambes', 'leg raise'],
};

export const synonymsOf = (exerciseId: string): readonly string[] => EXERCISE_SYNONYMS[exerciseId] ?? [];
