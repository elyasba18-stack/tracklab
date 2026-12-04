/**
 * Exports de Réglages (V10.3.1, V10.3.2) : sauvegarde JSON complète, CSV des séances, CSV de
 * biométrie, bilan complet en PDF (réimportable par le parseur universel).
 *
 * Chaque export lit d'abord TOUTES les tables utiles dans IndexedDB (promesses attendues),
 * puis construit le fichier et renvoie le décompte exact de ce qu'il contient : Réglages
 * l'affiche après le téléchargement, avec un avertissement explicite si la base est vide ou
 * si une séance en cours (non terminée) n'entre pas dans le CSV.
 */
import { cardioTotals, formatCardioTotals, isCardioExercise } from '../utils/cardio';
import { exportAll, getBodyMetrics, getEffectiveBodyweight, getSettings } from './database';
import { backupFileName, bodyweightCsvFileName, buildBodyweightCsv, buildSetsCsv, setsCsvFileName } from '../utils/export';
import { CSV_MIME } from '../utils/download';
import { buildReportPdf, type ReportRecordRow, type ReportSession } from '../utils/pdfReport';
import { computePersonalRecords, recordLabel, rollingAverage, type RecordKind } from '../utils/progression';
import { formatChrono, formatDistance, formatDuration, formatKg } from '../utils/metrics';
import type { Exercise, WorkoutSet } from '../types/workout';
import { BMI_CATEGORY_LABELS, bmiCategory, computeBmi, formatBmi } from '../utils/bmi';
import { BODY_FAT_BAND_LABELS, BODY_FAT_METHOD_LABELS, estimateComposition } from '../utils/bodyComposition';
import { version as APP_VERSION } from '../../package.json';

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
  /** Texte (JSON, CSV avec BOM) ou octets (PDF). */
  content: string | Uint8Array;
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
  return { fileName: setsCsvFileName(now), mimeType: CSV_MIME, content: buildSetsCsv({ ...payload, bodyweightKg }), counts: c, summary, empty: c.sets === 0 };
}

/** CSV de biométrie : une ligne par pesée, moyenne glissante sur 7 jours. */
export async function exportBodyMetricsCsv(now: number = Date.now()): Promise<ExportFile> {
  const metrics = await getBodyMetrics();
  const c: ExportCounts = { workouts: 0, sets: 0, metrics: metrics.length, activeWorkout: false };
  const summary = metrics.length === 0 ? `CSV exporté sans pesée : ${EMPTY_HINT}` : `Exporté : ${plural(metrics.length, 'pesée')}.`;
  return { fileName: bodyweightCsvFileName(now), mimeType: CSV_MIME, content: buildBodyweightCsv(metrics), counts: c, summary, empty: metrics.length === 0 };
}

// ───────────────────────────── Bilan complet (PDF, V10.3.2) ─────────────────────────────

const comma = (n: number, digits = 1) => String(Math.round(n * 10 ** digits) / 10 ** digits).replace('.', ',');
// Tiret ASCII : le signe moins typographique n'existe pas en WinAnsi (police PDF standard).
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${comma(Math.abs(n))}`;

/** Charge telle que le parseur universel la relit : « 80 kg », « +10 kg » (lest), « Poids du corps ». */
function loadCell(set: WorkoutSet, exercise: Exercise | undefined): string {
  const mode = exercise?.trackingMode ?? 'weighted';
  // V13.0.1 : cardio → réglages de la machine (« 5,5 km/h · 12 % », « Niv. 8 », « 42 étages »).
  if (mode === 'timed') return isCardioExercise(exercise) ? cardioCell(set) : '';
  if (mode === 'bodyweight') return set.addedWeightKg > 0 ? `+${formatKg(set.addedWeightKg)} kg` : 'Poids du corps';
  return `${formatKg(set.weightKg)} kg`;
}

function cardioCell(set: WorkoutSet): string {
  const c = set.cardio;
  if (!c) return '';
  const parts: string[] = [];
  if (c.speedKmh) parts.push(`${formatKg(c.speedKmh)} km/h`);
  if (c.inclinePct) parts.push(`${formatKg(c.inclinePct)} %`);
  if (c.level) parts.push(`Niv. ${c.level}`);
  if (c.floors) parts.push(`${c.floors} ét.`);
  if (c.rounds) parts.push(`${c.rounds} tours`);
  return parts.join(' · ');
}

const durationCell = (sec: number) => (sec <= 0 ? '' : Number.isInteger(sec) && sec >= 60 ? formatDuration(sec) : `${comma(sec)} s`);

function recordText(kind: RecordKind, value: number, distanceMeters: number | null, mode: Exercise['trackingMode']): string {
  switch (kind) {
    case 'maxWeight':
      return mode === 'bodyweight' ? `+${formatKg(value)} kg` : `${formatKg(value)} kg`;
    case 'oneRepMax':
    case 'setVolume':
      return `${formatKg(Math.round(value * 10) / 10)} kg`;
    case 'maxReps':
      return `${value} réps`;
    case 'bestTime':
      return `${formatChrono(value)}${distanceMeters ? ` sur ${formatDistance(distanceMeters)}` : ''}`;
    case 'maxDuration':
      return formatDuration(value);
  }
}

/** Bilan complet : résumé biométrique, records et historique détaillé des séances terminées. */
export async function exportReportPdf(now: number = Date.now()): Promise<ExportFile> {
  const [payload, bodyweightKg, settings] = await Promise.all([exportAll(), getEffectiveBodyweight(), getSettings()]);
  const exercises = new Map(payload.exercises.map((e) => [e.id, e]));
  const templates = new Map(payload.templates.map((t) => [t.id, t.name]));
  const finished = payload.workouts.filter((w) => w.endedAt !== null).sort((a, b) => a.startedAt - b.startedAt);
  const finishedIds = new Set(finished.map((w) => w.id));
  const done = payload.sets.filter((x) => x.completed && finishedIds.has(x.workoutId));

  // Records par exercice (calculés sur les séries validées) ; séries qui les détiennent marquées « PR ».
  const prSets = new Set<string>();
  const records: ReportRecordRow[] = [];
  const byExercise = new Map<string, WorkoutSet[]>();
  for (const x of done) byExercise.set(x.exerciseId, [...(byExercise.get(x.exerciseId) ?? []), x]);
  for (const [exerciseId, sets] of [...byExercise.entries()].sort((a, b) => (exercises.get(a[0])?.name ?? '').localeCompare(exercises.get(b[0])?.name ?? '', 'fr'))) {
    const exercise = exercises.get(exerciseId);
    const mode = exercise?.trackingMode ?? 'weighted';
    for (const r of computePersonalRecords(sets, mode, bodyweightKg)) {
      if (r.value <= 0) continue;
      if (r.kind !== 'setVolume') prSets.add(r.setId);
      records.push({ exercise: exercise?.name ?? 'Exercice inconnu', record: recordText(r.kind, r.value, r.distanceMeters, mode), kind: recordLabel(r.kind, mode) });
    }
  }

  const cardioOf = (sets: readonly WorkoutSet[]): string => {
    const t = cardioTotals(sets.filter((x) => isCardioExercise(exercises.get(x.exerciseId))));
    return t.count > 0 ? `Cardio ${formatCardioTotals(t)}` : '';
  };
  const sessions: ReportSession[] = [];
  for (const w of finished) {
    const sets = done.filter((x) => x.workoutId === w.id).sort((a, b) => a.order - b.order);
    if (sets.length === 0) continue;
    const perExercise = new Map<string, number>();
    const minutes = Math.max(1, Math.round(((w.endedAt ?? w.startedAt) - w.startedAt) / 60_000));
    sessions.push({
      firstSetAt: Math.min(...sets.map((x) => x.completedAt ?? w.startedAt)),
      title: w.title ?? (w.templateId ? (templates.get(w.templateId) ?? 'Modèle supprimé') : 'Séance libre'),
      summary: [
        `${minutes} min`,
        w.sessionRpe ? `Effort de séance ${w.sessionRpe}/10` : '',
        plural(sets.length, 'série'),
        // V12.2 : temps de cardio de la séance (tapis, vélo, rameur…), hors volume total.
        cardioOf(sets),
      ]
        .filter(Boolean)
        .join(' · '),
      rows: sets.map((x) => {
        const exercise = exercises.get(x.exerciseId);
        const n = (perExercise.get(x.exerciseId) ?? 0) + 1;
        perExercise.set(x.exerciseId, n);
        const timed = exercise?.trackingMode === 'timed';
        return {
          exercise: exercise?.name ?? 'Exercice inconnu',
          setNumber: n,
          load: loadCell(x, exercise),
          reps: timed ? '' : String(x.reps),
          duration: timed ? durationCell(x.durationSec) : '',
          distance: x.distanceMeters ? `${comma(x.distanceMeters, 0)} m` : '',
          rpe: x.rpe ? String(x.rpe) : '',
          pr: prSets.has(x.id),
          warmup: Boolean(x.isWarmup),
        };
      }),
    });
  }

  // Résumé biométrique, sans aucune date (une date deviendrait un contexte de séance à la relecture).
  const points = rollingAverage(payload.bodyMetrics);
  const notes = new Map(payload.bodyMetrics.map((m) => [m.date, m.note]));
  const last = points[points.length - 1];
  const first = points[0];
  const currentKg = last?.weightKg ?? settings.defaultBodyweightKg;
  const target = settings.targetWeightKg;
  const bmiText = (kg: number | null) => {
    const bmi = computeBmi(kg, settings.heightCm);
    return bmi === null ? '—' : `${formatBmi(bmi)} (${BMI_CATEGORY_LABELS[bmiCategory(bmi)]})`;
  };
  const bodySummary = [
    `Poids actuel : ${comma(currentKg)} kg${last ? '' : ' (poids par défaut, aucune pesée)'} · poids cible : ${target ? `${comma(target)} kg · écart : ${signed(currentKg - target)} kg` : 'non défini'}`,
    settings.heightCm
      ? `Taille : ${settings.heightCm} cm · IMC actuel : ${bmiText(currentKg)} · IMC cible : ${target ? bmiText(target) : 'non défini'}`
      : 'Taille non renseignée : IMC non calculé.',
    `Sexe : ${settings.sex === 'male' ? 'Homme' : settings.sex === 'female' ? 'Femme' : 'non renseigné'} · ${settings.ageYears ? `âge : ${settings.ageYears} ans` : 'âge non renseigné'}`,
    ...(settings.waistCm
      ? [`Mensurations (cm) : taille ${comma(settings.waistCm)} · cou ${settings.neckCm ? comma(settings.neckCm) : '—'}${settings.sex === 'female' && settings.hipCm ? ` · hanches ${comma(settings.hipCm)}` : ''}`]
      : []),
    ...(() => {
      const latestWaist = [...payload.bodyMetrics].reverse().find((m) => m.waistCm)?.waistCm ?? settings.waistCm;
      const c = estimateComposition(currentKg, { sex: settings.sex, ageYears: settings.ageYears, heightCm: settings.heightCm, waistCm: latestWaist, neckCm: settings.neckCm, hipCm: settings.hipCm });
      return c
        ? [
            `Masse grasse estimée : ${comma(c.bodyFatPct)} % (${BODY_FAT_BAND_LABELS[c.band]}) · masse grasse ${comma(c.fatMassKg)} kg · masse maigre ${comma(c.leanMassKg)} kg`,
            `Estimation par ${BODY_FAT_METHOD_LABELS[c.method]}, à titre indicatif.`,
          ]
        : ['Composition corporelle non estimée : sexe, taille et âge (ou mensurations) nécessaires.'];
    })(),
    ...(last
      ? [
          `Moyenne sur 7 jours : ${comma(last.average)} kg · ${plural(points.length, 'pesée enregistrée', 'pesées enregistrées')} · évolution depuis la première : ${signed(last.weightKg - (first?.weightKg ?? last.weightKg))} kg`,
        ]
      : []),
  ];

  const { bytes } = buildReportPdf({
    generatedAt: now,
    appVersion: APP_VERSION,
    bodySummary,
    metrics: points.map((p) => ({ date: p.date, weightKg: p.weightKg, average: p.average, note: notes.get(p.date) ?? '' })),
    records,
    sessions,
  });
  const setCount = sessions.reduce((n, x) => n + x.rows.length, 0);
  const c: ExportCounts = { workouts: sessions.length, sets: setCount, metrics: points.length, activeWorkout: payload.workouts.some((w) => w.endedAt === null) };
  const empty = sessions.length === 0 && points.length === 0;
  const d = new Date(now);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return {
    fileName: `tracklab-bilan-${day}.pdf`,
    mimeType: 'application/pdf',
    content: bytes,
    counts: c,
    summary: empty ? `Bilan PDF exporté sans séance ni pesée : ${EMPTY_HINT}` : `Bilan PDF exporté : ${plural(c.workouts, 'séance')}, ${plural(c.sets, 'série')}, ${plural(c.metrics, 'pesée')}.`,
    empty,
  };
}
