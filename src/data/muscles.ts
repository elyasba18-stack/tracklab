/**
 * Référentiel musculaire unique (V12.2.1) : faisceaux, groupes parents (filtres, créateur),
 * muscles de la silhouette (onglet Corps), libellés, repères, synonymes de recherche et
 * conversion des anciens identifiants. Tous les écrans, exports et le copilote lisent
 * ces listes (vérifié par les tests) ; `src/types/workout.ts` les réexporte.
 */

/** Identifiants standardisés des groupes musculaires (V2). */
/**
 * Faisceaux musculaires (V12) : 23 sous-zones regroupées sous 6 groupes parents
 * (`MUSCLE_PARENTS`). Remplacent les 12 groupes génériques des V2 à V11, convertis par
 * `LEGACY_MUSCLE_MAP` (migration Dexie v9 et import des anciennes sauvegardes).
 */
export const MUSCLE_GROUPS = [
  'deltoid_anterior',
  'deltoid_lateral',
  'deltoid_posterior',
  'chest_upper',
  'chest_mid',
  'chest_lower',
  'traps_upper',
  'traps_mid_rhomboids',
  'lats',
  'lower_back',
  'biceps',
  'triceps_lateral',
  'triceps_long',
  'forearms',
  'quads',
  'hamstrings',
  'glutes',
  'adductors',
  'calves',
  'abs_rectus',
  'abs_obliques',
] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

/** Groupes parents (schéma corporel, filtres, créateur d'exercice). */
export const MUSCLE_PARENTS = [
  { id: 'shoulders', label: 'Épaules', short: 'Épaules', muscles: ['deltoid_anterior', 'deltoid_lateral', 'deltoid_posterior'] },
  { id: 'chest', label: 'Pectoraux', short: 'Pectoraux', muscles: ['chest_upper', 'chest_mid', 'chest_lower'] },
  { id: 'back', label: 'Dos', short: 'Dos', muscles: ['traps_upper', 'traps_mid_rhomboids', 'lats', 'lower_back'] },
  { id: 'arms', label: 'Bras', short: 'Bras', muscles: ['biceps', 'triceps_lateral', 'triceps_long', 'forearms'] },
  { id: 'legs', label: 'Jambes & fessiers', short: 'Jambes', muscles: ['quads', 'hamstrings', 'glutes', 'adductors', 'calves'] },
  { id: 'abs', label: 'Abdominaux', short: 'Abdominaux', muscles: ['abs_rectus', 'abs_obliques'] },
] as const satisfies readonly { id: string; label: string; short: string; muscles: readonly MuscleGroup[] }[];
export type MuscleParent = (typeof MUSCLE_PARENTS)[number]['id'];

/** Groupe parent d'un faisceau. */
export function parentOf(muscle: MuscleGroup): MuscleParent {
  return MUSCLE_PARENTS.find((p) => (p.muscles as readonly MuscleGroup[]).includes(muscle))!.id;
}

export function musclesOfParent(parent: MuscleParent): readonly MuscleGroup[] {
  return MUSCLE_PARENTS.find((p) => p.id === parent)!.muscles;
}

/**
 * Muscles touchables sur la silhouette (V12.0.1) : chaque muscle dessiné est cliquable seul.
 * Un muscle à plusieurs faisceaux (Épaules, Pectoraux, Trapèzes, Triceps, Abdominaux) affiche
 * ses faisceaux détaillés ; un muscle simple, directement sa fiche.
 */
export const MAP_MUSCLES = [
  { id: 'shoulders', label: 'Épaules', muscles: ['deltoid_anterior', 'deltoid_lateral', 'deltoid_posterior'] },
  { id: 'chest', label: 'Pectoraux', muscles: ['chest_upper', 'chest_mid', 'chest_lower'] },
  { id: 'traps', label: 'Trapèzes', muscles: ['traps_upper', 'traps_mid_rhomboids'] },
  { id: 'lats', label: 'Grand dorsal', muscles: ['lats'] },
  { id: 'lower_back', label: 'Lombaires', muscles: ['lower_back'] },
  { id: 'biceps', label: 'Biceps', muscles: ['biceps'] },
  { id: 'triceps', label: 'Triceps', muscles: ['triceps_lateral', 'triceps_long'] },
  { id: 'forearms', label: 'Avant-bras', muscles: ['forearms'] },
  { id: 'abs', label: 'Abdominaux', muscles: ['abs_rectus', 'abs_obliques'] },
  { id: 'quads', label: 'Quadriceps', muscles: ['quads'] },
  { id: 'adductors', label: 'Adducteurs', muscles: ['adductors'] },
  { id: 'hamstrings', label: 'Ischio-jambiers', muscles: ['hamstrings'] },
  { id: 'glutes', label: 'Fessiers', muscles: ['glutes'] },
  { id: 'calves', label: 'Mollets', muscles: ['calves'] },
] as const satisfies readonly { id: string; label: string; muscles: readonly MuscleGroup[] }[];
export type MapMuscle = (typeof MAP_MUSCLES)[number]['id'];

/** Muscle de la silhouette auquel appartient un faisceau. */
export function mapMuscleOf(muscle: MuscleGroup): MapMuscle {
  return MAP_MUSCLES.find((p) => (p.muscles as readonly MuscleGroup[]).includes(muscle))!.id;
}

export function mapMuscleInfo(id: MapMuscle): { id: MapMuscle; label: string; muscles: readonly MuscleGroup[] } {
  return MAP_MUSCLES.find((p) => p.id === id)!;
}

/**
 * Anciens identifiants, convertis vers les faisceaux (migration Dexie et import d'anciennes
 * sauvegardes ou de CSV) : V1 (`back`, `core`…) et V2 à V11 (`chest`, `shoulders`…).
 * Un identifiant sans équivalent est simplement retiré.
 */
export const LEGACY_MUSCLE_MAP: Readonly<Record<string, readonly MuscleGroup[]>> = {
  // V2 à V11 (12 groupes)
  chest: ['chest_mid'],
  shoulders: ['deltoid_lateral'],
  back_upper: ['traps_mid_rhomboids'],
  abs: ['abs_rectus'],
  triceps: ['triceps_lateral'],
  // V1
  back: ['traps_mid_rhomboids', 'lats'],
  core: ['abs_rectus'],
  abductors: ['glutes'],
  'full-body': [],
};

export const MUSCLE_LABELS: Record<MuscleGroup, string> = {
  deltoid_anterior: 'Deltoïde antérieur',
  deltoid_lateral: 'Deltoïde latéral',
  deltoid_posterior: 'Deltoïde postérieur',
  chest_upper: 'Pectoraux · faisceau claviculaire',
  chest_mid: 'Pectoraux · faisceau sternal',
  chest_lower: 'Pectoraux · faisceau inférieur',
  traps_upper: 'Trapèzes supérieurs',
  traps_mid_rhomboids: 'Trapèzes moyens & rhomboïdes',
  lats: 'Grand dorsal',
  lower_back: 'Lombaires',
  biceps: 'Biceps & brachial',
  triceps_lateral: 'Triceps · chefs latéral & médial',
  triceps_long: 'Triceps · chef long',
  forearms: 'Avant-bras & poigne',
  quads: 'Quadriceps',
  hamstrings: 'Ischio-jambiers',
  glutes: 'Fessiers',
  adductors: 'Adducteurs',
  calves: 'Mollets',
  abs_rectus: 'Grand droit',
  abs_obliques: 'Obliques & transverse',
};

/**
 * Faisceaux désignés par un texte de muscle (colonne « Muscle principal » d'un CSV, import) :
 * libellé actuel, ancien libellé des V2 à V11 (« Pectoraux », « Épaules »…) ou identifiant.
 * Plusieurs muscles peuvent être séparés par « , ; / + ».
 */
export function musclesFromText(text: string): MuscleGroup[] {
  const key = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const byLabel = new Map<string, MuscleGroup[]>([
    ...MUSCLE_GROUPS.map((m) => [key(MUSCLE_LABELS[m]), [m]] as [string, MuscleGroup[]]),
    ...MUSCLE_GROUPS.map((m) => [key(m), [m]] as [string, MuscleGroup[]]),
    ...Object.entries(LEGACY_MUSCLE_MAP).map(([k, v]) => [key(k), [...v]] as [string, MuscleGroup[]]),
    ...Object.entries(LEGACY_MUSCLE_LABELS).map(([k, v]) => [key(k), [v]] as [string, MuscleGroup[]]),
  ]);
  const found: MuscleGroup[] = [];
  for (const part of text.split(/[,;/+]/)) for (const m of byLabel.get(key(part)) ?? []) if (!found.includes(m)) found.push(m);
  return found;
}

/** Libellés des V2 à V11, relus à l'import des anciens CSV et PDF. */
export const LEGACY_MUSCLE_LABELS: Readonly<Record<string, MuscleGroup>> = {
  Pectoraux: 'chest_mid',
  'Haut du dos': 'traps_mid_rhomboids',
  Dorsaux: 'lats',
  Épaules: 'deltoid_lateral',
  Triceps: 'triceps_lateral',
  'Avant-bras': 'forearms',
  Abdominaux: 'abs_rectus',
  Ischios: 'hamstrings',
  Biceps: 'biceps',
  Trapèzes: 'traps_upper',
};

/** Libellé court d'un faisceau, affiché sous le titre de son groupe (puces du créateur, feuille « = »). */
export const MUSCLE_SHORT_LABELS: Record<MuscleGroup, string> = {
  deltoid_anterior: 'Antérieur (avant)',
  deltoid_lateral: 'Latéral (milieu)',
  deltoid_posterior: 'Postérieur (arrière)',
  chest_upper: 'Haut (claviculaire)',
  chest_mid: 'Milieu (sternal)',
  chest_lower: 'Bas (inférieur)',
  traps_upper: 'Trapèzes supérieurs',
  traps_mid_rhomboids: 'Trapèzes moyens & rhomboïdes',
  lats: 'Grand dorsal',
  lower_back: 'Lombaires',
  biceps: 'Biceps & brachial',
  triceps_lateral: 'Triceps latéral & médial',
  triceps_long: 'Triceps chef long',
  forearms: 'Avant-bras & poigne',
  quads: 'Quadriceps',
  hamstrings: 'Ischio-jambiers',
  glutes: 'Fessiers',
  adductors: 'Adducteurs',
  calves: 'Mollets',
  abs_rectus: 'Grand droit',
  abs_obliques: 'Obliques & transverse',
};

/** Repère de position, affiché sous le nom du faisceau (« avant », « haut »…). */
export const MUSCLE_HINTS: Record<MuscleGroup, string> = {
  deltoid_anterior: 'avant de l’épaule',
  deltoid_lateral: 'milieu de l’épaule',
  deltoid_posterior: 'arrière de l’épaule',
  chest_upper: 'haut des pectoraux',
  chest_mid: 'milieu des pectoraux',
  chest_lower: 'bas des pectoraux',
  traps_upper: 'haut du dos, cou',
  traps_mid_rhomboids: 'milieu du dos, entre les omoplates',
  lats: 'largeur du dos',
  lower_back: 'bas du dos',
  biceps: 'avant du bras',
  triceps_lateral: 'arrière du bras, côté extérieur',
  triceps_long: 'arrière du bras, côté intérieur',
  forearms: 'avant-bras, préhension',
  quads: 'avant de la cuisse',
  hamstrings: 'arrière de la cuisse',
  glutes: 'fessiers',
  adductors: 'intérieur de la cuisse',
  calves: 'mollets',
  abs_rectus: 'abdominaux « tablette »',
  abs_obliques: 'flancs, sangle',
};

/** Synonymes courants de chaque faisceau (V12) : mots du groupe, puis termes précis. */
export const MUSCLE_SYNONYMS: Readonly<Record<MuscleGroup, readonly string[]>> = {
  deltoid_anterior: ['epaules', 'deltoides', 'delts', 'avant d epaule', 'deltoide anterieur'],
  deltoid_lateral: ['epaules', 'deltoides', 'delts', 'deltoide lateral'],
  deltoid_posterior: ['epaules', 'deltoides', 'delts', 'arriere d epaule', 'deltoide posterieur'],
  chest_upper: ['pecs', 'pectoraux', 'pec', 'poitrine', 'torse', 'haut des pecs', 'claviculaire'],
  chest_mid: ['pecs', 'pectoraux', 'pec', 'poitrine', 'torse', 'sternal'],
  chest_lower: ['pecs', 'pectoraux', 'pec', 'poitrine', 'torse', 'bas des pecs'],
  traps_upper: ['dos', 'trapezes', 'traps', 'haut du dos'],
  traps_mid_rhomboids: ['dos', 'haut du dos', 'milieu du dos', 'trapezes moyens', 'rhomboides'],
  lats: ['dos', 'dorsaux', 'grand dorsal', 'lats'],
  lower_back: ['dos', 'lombaires', 'bas du dos'],
  biceps: ['biceps', 'bras', 'brachial'],
  triceps_lateral: ['triceps', 'bras'],
  triceps_long: ['triceps', 'bras', 'chef long'],
  forearms: ['avant bras', 'avantbras', 'poignets', 'grip', 'prehension', 'bras'],
  quads: ['quadriceps', 'quadris', 'quads', 'cuisses', 'jambes'],
  hamstrings: ['ischios', 'ischio jambiers', 'ischiojambiers', 'jambes'],
  glutes: ['fessiers', 'fesses', 'glutes', 'jambes'],
  adductors: ['adducteurs', 'interieur cuisse', 'jambes'],
  calves: ['mollets', 'jambes'],
  abs_rectus: ['abdos', 'abdominaux', 'abdo', 'gainage', 'sangle', 'core', 'grand droit'],
  abs_obliques: ['abdos', 'abdominaux', 'abdo', 'gainage', 'sangle', 'core', 'obliques', 'transverse'],
};

// ───────────────────────── Affichage unifié (V12.2.1) ─────────────────────────

/**
 * Nom du faisceau dans son muscle de la silhouette (« Deltoïde latéral » sous Épaules,
 * « Chef long » sous Triceps) ; un muscle simple garde son propre nom.
 */
export const MUSCLE_HEAD_LABELS: Record<MuscleGroup, string> = {
  deltoid_anterior: 'Deltoïde antérieur',
  deltoid_lateral: 'Deltoïde latéral',
  deltoid_posterior: 'Deltoïde postérieur',
  chest_upper: 'Faisceau claviculaire (haut)',
  chest_mid: 'Faisceau sternal (milieu)',
  chest_lower: 'Faisceau inférieur (bas)',
  traps_upper: 'Supérieurs',
  traps_mid_rhomboids: 'Moyens & rhomboïdes',
  lats: 'Grand dorsal',
  lower_back: 'Lombaires',
  biceps: 'Biceps & brachial',
  triceps_lateral: 'Chefs latéral & médial',
  triceps_long: 'Chef long',
  forearms: 'Avant-bras & poigne',
  quads: 'Quadriceps',
  hamstrings: 'Ischio-jambiers',
  glutes: 'Fessiers',
  adductors: 'Adducteurs',
  calves: 'Mollets',
  abs_rectus: 'Grand droit',
  abs_obliques: 'Obliques & transverse',
};

/**
 * Libellé d'affichage d'un faisceau, comme sur la silhouette : « Épaules · Deltoïde latéral »,
 * « Pectoraux · Faisceau claviculaire (haut) », « Triceps · Chef long » ; un muscle simple
 * s'affiche seul (« Biceps & brachial », « Quadriceps »).
 */
export function muscleDisplayLabel(muscle: MuscleGroup): string {
  const group = mapMuscleInfo(mapMuscleOf(muscle));
  return group.muscles.length > 1 ? `${group.label} · ${MUSCLE_HEAD_LABELS[muscle]}` : MUSCLE_HEAD_LABELS[muscle];
}

/** Muscles de la silhouette d'un groupe parent, dans l'ordre (Bras → Biceps, Triceps, Avant-bras). */
export function mapMusclesOfParent(parent: MuscleParent): { id: MapMuscle; label: string; muscles: readonly MuscleGroup[] }[] {
  const heads = musclesOfParent(parent);
  return MAP_MUSCLES.filter((g) => g.muscles.some((m) => (heads as readonly MuscleGroup[]).includes(m)));
}
