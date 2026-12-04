import {
  CATEGORY_LABELS,
  MUSCLE_LABELS,
  type BodyMetric,
  type Exercise,
  type TrackingMode,
  type Workout,
  type WorkoutSet,
  type WorkoutTemplate,
} from '../types/workout';
import { DEFAULT_BODYWEIGHT_KG, effectiveLoadKg, setVolume } from './metrics';
import { estimateOneRepMax, rollingAverage } from './progression';

/**
 * Export avancé (V6) : sauvegarde JSON vérifiée et exports CSV analytiques.
 * Fonctions pures (aucun accès au DOM ni à la base) : le téléchargement est fait par l'UI.
 */

// ───────────────────────────── Intégrité JSON ─────────────────────────────

/** Copie à clés triées (récursive), pour une sérialisation indépendante de l'ordre des clés. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/** JSON canonique : mêmes données → même chaîne, quel que soit l'ordre des clés. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

/**
 * Somme de contrôle légère (FNV-1a 32 bits, hexadécimal) du JSON canonique, champ
 * `checksum` exclu. Détecte un fichier tronqué, corrompu ou modifié à la main ;
 * ce n'est pas une signature cryptographique.
 */
export function computeChecksum(payload: Record<string, unknown>): string {
  const { checksum: _ignored, ...data } = payload;
  const text = stableStringify(data);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function isChecksumValid(payload: Record<string, unknown>): boolean {
  return typeof payload.checksum === 'string' && payload.checksum === computeChecksum(payload);
}

// ───────────────────────────── Noms de fichiers & rappel ─────────────────────────────

const dayStamp = (timestamp: number): string => {
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const backupFileName = (at: number) => `tracklab-backup-${dayStamp(at)}.json`;
export const setsCsvFileName = (at: number) => `tracklab-seances-${dayStamp(at)}.csv`;
export const bodyweightCsvFileName = (at: number) => `tracklab-biometrie-${dayStamp(at)}.csv`;

/** Délai au-delà duquel Réglages rappelle d'exporter une sauvegarde. */
export const BACKUP_REMINDER_DAYS = 7; // V11.3 : rappel après 7 jours (14 auparavant)

export interface BackupStatus {
  /** Jours entiers depuis la dernière sauvegarde, `null` si jamais. */
  daysSince: number | null;
  overdue: boolean;
}

export function backupStatus(lastBackupAt: number | null, now: number): BackupStatus {
  if (lastBackupAt === null) return { daysSince: null, overdue: true };
  const daysSince = Math.max(0, Math.floor((now - lastBackupAt) / 86_400_000));
  return { daysSince, overdue: daysSince > BACKUP_REMINDER_DAYS };
}

// ───────────────────────────── CSV (Excel / Google Sheets) ─────────────────────────────

/** UTF-8 avec BOM : Excel reconnaît l'encodage et affiche correctement les accents. */
export const CSV_BOM = '\uFEFF'; // échappement explicite : un BOM littéral, invisible, peut être supprimé par un éditeur
export const CSV_SEPARATOR = ';';
const CSV_EOL = '\r\n';

export type CsvCell = string | number | null;

/** Nombre au format français (virgule décimale, sans séparateur de milliers), 2 décimales max. */
export function formatCsvNumber(value: number): string {
  return String(Math.round(value * 100) / 100).replace('.', ',');
}

/**
 * Échappe une cellule : guillemets si elle contient le séparateur, un guillemet ou un
 * saut de ligne ; neutralise l'injection de formule (texte commençant par = + - @).
 */
export function escapeCsvCell(cell: CsvCell): string {
  if (cell === null) return '';
  if (typeof cell === 'number') return Number.isFinite(cell) ? formatCsvNumber(cell) : '';
  let text = cell;
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Document CSV complet : BOM, séparateur `;`, fins de ligne CRLF. */
export function toCsv(header: readonly string[], rows: ReadonlyArray<readonly CsvCell[]>): string {
  const lines = [header, ...rows].map((row) => row.map(escapeCsvCell).join(CSV_SEPARATOR));
  return CSV_BOM + lines.join(CSV_EOL) + CSV_EOL;
}

export const SETS_CSV_HEADER = [
  'Date',
  'Séance',
  'Exercice',
  'Catégorie',
  'Muscle principal',
  'Série n°',
  'Poids (kg)',
  'Lest (kg)',
  'Répétitions',
  'Durée (s)',
  'Distance (m)',
  'Effort (1-10)',
  'Max estimé (kg)',
  'Volume total (kg)',
  'Échauffement',
  // V12.2 : cardio en salle (réglages et mesures de la machine), vides pour la musculation.
  'Vitesse (km/h)',
  'Inclinaison (%)',
  'Niveau',
  'Étages',
  'Tours',
  'Calories (kcal)',
  'FC moyenne (bpm)',
] as const;

const dateTime = (timestamp: number): string => {
  const d = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dayStamp(timestamp)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export interface SetsCsvInput {
  exercises: readonly Exercise[];
  workouts: readonly Workout[];
  sets: readonly WorkoutSet[];
  templates: readonly Pick<WorkoutTemplate, 'id' | 'name'>[];
  /** Poids de corps de repli pour les séries au poids du corps sans relevé. */
  bodyweightKg?: number;
}

/** Une ligne par série validée, de la plus ancienne à la plus récente. */
export function buildSetsCsv({ exercises, workouts, sets, templates, bodyweightKg = DEFAULT_BODYWEIGHT_KG }: SetsCsvInput): string {
  const exerciseById = new Map(exercises.map((e) => [e.id, e]));
  const workoutById = new Map(workouts.map((w) => [w.id, w]));
  const templateName = new Map(templates.map((t) => [t.id, t.name]));

  const done = sets
    .filter((s) => s.completed)
    .sort((a, b) => {
      const wa = workoutById.get(a.workoutId)?.startedAt ?? 0;
      const wb = workoutById.get(b.workoutId)?.startedAt ?? 0;
      return wa - wb || a.order - b.order;
    });

  const indexInExercise = new Map<string, number>();
  const rows = done.map((set): CsvCell[] => {
    const exercise = exerciseById.get(set.exerciseId);
    const workout = workoutById.get(set.workoutId);
    const mode: TrackingMode = exercise?.trackingMode ?? 'weighted';
    const key = `${set.workoutId}|${set.exerciseId}`;
    const n = (indexInExercise.get(key) ?? 0) + 1;
    indexInExercise.set(key, n);

    const primary = exercise?.muscles[0];
    const oneRepMax = mode === 'timed' ? 0 : estimateOneRepMax(effectiveLoadKg(set, mode, bodyweightKg), set.reps);
    return [
      dateTime(set.completedAt ?? workout?.startedAt ?? 0),
      workout?.title ?? (workout?.templateId ? (templateName.get(workout.templateId) ?? 'Modèle supprimé') : 'Séance libre'),
      exercise?.name ?? 'Exercice inconnu',
      exercise ? CATEGORY_LABELS[exercise.category] : '',
      primary ? MUSCLE_LABELS[primary] : '',
      n,
      mode === 'weighted' ? set.weightKg : null,
      mode === 'bodyweight' ? set.addedWeightKg : null,
      mode === 'timed' ? null : set.reps,
      mode === 'timed' ? set.durationSec : null,
      set.distanceMeters,
      set.rpe,
      oneRepMax > 0 ? oneRepMax : null,
      setVolume(set, mode, bodyweightKg),
      set.isWarmup ? 'oui' : null,
      set.cardio?.speedKmh ?? null,
      set.cardio?.inclinePct ?? null,
      set.cardio?.level ?? null,
      set.cardio?.floors ?? null,
      set.cardio?.rounds ?? null,
      set.cardio?.calories ?? null,
      set.cardio?.avgHeartRate ?? null,
    ];
  });
  return toCsv(SETS_CSV_HEADER, rows);
}

export const BODYWEIGHT_CSV_HEADER = ['Date', 'Poids (kg)', 'Moyenne 7 jours (kg)', 'Note'] as const;

/** Une ligne par mesure de poids, avec la moyenne glissante sur 7 jours. */
export function buildBodyweightCsv(metrics: readonly BodyMetric[]): string {
  const notes = new Map(metrics.map((m) => [m.date, m.note]));
  const rows = rollingAverage(metrics).map((p): CsvCell[] => [p.date, p.weightKg, p.average, notes.get(p.date) || null]);
  return toCsv(BODYWEIGHT_CSV_HEADER, rows);
}
