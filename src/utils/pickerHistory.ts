/**
 * Sélecteur d'exercices trié par historique (V12.1) — fonctions pures, testées.
 * Tout vient du Carnet de l'utilisateur (`getExerciseReferences`) : aucune valeur d'exemple.
 */
import type { ExerciseReference } from '../db/database';
import type { TrackingMode } from '../types/workout';
import { formatKg } from './metrics';
import { formatCardioSummary } from './cardio';

type Named = { id: string; name: string };

/**
 * Sépare une liste d'exercices en « Mes exercices » (déjà faits, du plus récent au plus
 * ancien) et « Autres exercices » (jamais faits, par ordre alphabétique).
 */
export function splitByHistory<T extends Named>(list: readonly T[], lastAt: ReadonlyMap<string, number>): { recent: T[]; others: T[] } {
  const byName = (a: T, b: T) => a.name.localeCompare(b.name, 'fr');
  const recent = list.filter((e) => lastAt.has(e.id)).sort((a, b) => lastAt.get(b.id)! - lastAt.get(a.id)! || byName(a, b));
  const others = list.filter((e) => !lastAt.has(e.id)).sort(byName);
  return { recent, others };
}

/** Date de dernière exécution de chaque exercice déjà fait. */
export function lastDoneMap(references: ReadonlyMap<string, ExerciseReference> | undefined): Map<string, number> {
  const map = new Map<string, number>();
  for (const [id, ref] of references ?? []) if (ref.last) map.set(id, ref.last.at);
  return map;
}

const DAY_MS = 86_400_000;
const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** « aujourd'hui », « hier », « il y a 3j », « il y a 2 sem. », « il y a 4 mois », « il y a 1 an ». */
export function formatRelativeDay(at: number, now: number): string {
  const days = Math.max(0, Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS));
  if (days === 0) return "aujourd'hui";
  if (days === 1) return 'hier';
  if (days < 14) return `il y a ${days}j`;
  if (days < 60) return `il y a ${Math.floor(days / 7)} sem.`;
  if (days < 365) return `il y a ${Math.floor(days / 30)} mois`;
  const years = Math.floor(days / 365);
  return `il y a ${years} an${years > 1 ? 's' : ''}`;
}

const reps = (n: number) => `${n} rép${n > 1 ? 's' : ''}`;

/**
 * « Dernière : 80 kg × 8 réps (il y a 3j) » : série la plus lourde de la séance la plus
 * récente sur cet exercice ; au poids du corps « Poids du corps +10 kg × 6 réps » ; en
 * chronométré, durée (et distance).
 */
export function formatLastPerformance(last: NonNullable<ExerciseReference['last']>, mode: TrackingMode, now: number): string {
  let perf: string;
  if (mode === 'timed') perf = formatCardioSummary(last); // « 30:00 · 5,23 km » (V12.2)
  else if (mode === 'bodyweight') perf = `Poids du corps${last.addedWeightKg > 0 ? ` +${formatKg(last.addedWeightKg)} kg` : ''} × ${reps(last.reps)}`;
  else perf = last.weightKg > 0 ? `${formatKg(last.weightKg)} kg × ${reps(last.reps)}` : `Poids du corps × ${reps(last.reps)}`;
  return `Dernière : ${perf} (${formatRelativeDay(last.at, now)})`;
}
