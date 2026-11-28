/**
 * Exports de Réglages (V10.3.1) : sauvegarde JSON complète, CSV des séances, CSV de biométrie.
 *
 * Chaque export lit d'abord TOUTES les tables utiles dans IndexedDB (promesses attendues),
 * puis construit le fichier et renvoie le décompte exact de ce qu'il contient : Réglages
 * l'affiche après le téléchargement, avec un avertissement explicite si la base est vide ou
 * si une séance en cours (non terminée) n'entre pas dans le CSV.
 */
import { exportAll, getBodyMetrics, getEffectiveBodyweight } from './database';
import { backupFileName, bodyweightCsvFileName, buildBodyweightCsv, buildSetsCsv, setsCsvFileName } from '../utils/export';

export interface ExportCounts {
  /** Séances présentes dans le fichier (JSON : terminées ; CSV : ayant au moins une série validée). */
  workouts: number;
  /** Séries présentes dans le fichier (validées pour le CSV). */
  sets: number;
  metrics: number;
  /** Séance en cours (non terminée) : dans la sauvegarde JSON, absente du CSV tant qu'elle n'est pas terminée. */
  activeWorkout: boolean;
}

export interface ExportFile {
  fileName: string;
  mimeType: string;
  content: string;
  counts: ExportCounts;
  /** Texte de confirmation : « Exporté : 4 séances, 18 séries » ou avertissement. */
  summary: string;
  /** `true` si le fichier ne contient aucune donnée saisie (base vide sur cet appareil). */
  empty: boolean;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const EMPTY_HINT = "rien n'est enregistré dans ce navigateur. Les données restent sur l'appareil et le navigateur où elles ont été saisies (l'app installée et un onglet d'un autre navigateur ne partagent pas leurs données).";

/** Sauvegarde complète : toutes les tables (séances terminées et en cours, séries, pesées…). */
export async function exportFullBackupJson(now: number = Date.now()): Promise<ExportFile> {
  const payload = await exportAll();
  const active = payload.workouts.some((w) => w.endedAt === null);
  const c: ExportCounts = {
    workouts: payload.workouts.filter((w) => w.endedAt !== null).length,
    sets: payload.sets.length,
    metrics: payload.bodyMetrics.length,
    activeWorkout: active,
  };
  const empty = payload.workouts.length === 0 && payload.sets.length === 0 && payload.bodyMetrics.length === 0;
  const summary = empty
    ? `Sauvegarde exportée, mais sans séance ni pesée : ${EMPTY_HINT}`
    : `Exporté : ${plural(c.workouts, 'séance')}, ${plural(c.sets, 'série')}, ${plural(c.metrics, 'pesée')}${active ? ' (+ la séance en cours)' : ''}.`;
  return { fileName: backupFileName(now), mimeType: 'application/json', content: JSON.stringify(payload, null, 2), counts: c, summary, empty };
}

/** CSV des séances : une ligne par série validée (séance en cours comprise). */
export async function exportWorkoutsCsv(now: number = Date.now()): Promise<ExportFile> {
  const [payload, bodyweightKg] = await Promise.all([exportAll(), getEffectiveBodyweight()]);
  const done = payload.sets.filter((s) => s.completed);
  const workoutIds = new Set(done.map((s) => s.workoutId));
  const active = payload.workouts.find((w) => w.endedAt === null);
  const unvalidated = payload.sets.length - done.length;
  const c: ExportCounts = { workouts: workoutIds.size, sets: done.length, metrics: 0, activeWorkout: active !== undefined };
  const note = unvalidated > 0 ? ` ${plural(unvalidated, 'série non validée', 'séries non validées')} non exportée${unvalidated > 1 ? 's' : ''} (cochez-les pour les inclure).` : '';
  const summary = c.sets === 0 ? `CSV exporté sans série validée : ${unvalidated > 0 ? 'cochez vos séries pour les inclure.' : EMPTY_HINT}` : `Exporté : ${plural(c.workouts, 'séance')}, ${plural(c.sets, 'série')}.${note}`;
  return { fileName: setsCsvFileName(now), mimeType: 'text/csv;charset=utf-8', content: buildSetsCsv({ ...payload, bodyweightKg }), counts: c, summary, empty: c.sets === 0 };
}

/** CSV de biométrie : une ligne par pesée, moyenne glissante sur 7 jours. */
export async function exportBodyMetricsCsv(now: number = Date.now()): Promise<ExportFile> {
  const metrics = await getBodyMetrics();
  const c: ExportCounts = { workouts: 0, sets: 0, metrics: metrics.length, activeWorkout: false };
  const summary = metrics.length === 0 ? `CSV exporté sans pesée : ${EMPTY_HINT}` : `Exporté : ${plural(metrics.length, 'pesée')}.`;
  return { fileName: bodyweightCsvFileName(now), mimeType: 'text/csv;charset=utf-8', content: buildBodyweightCsv(metrics), counts: c, summary, empty: metrics.length === 0 };
}
