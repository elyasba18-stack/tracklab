/**
 * Contexte d'entraînement compact (V10) — LECTURE SEULE via l'adaptateur gelé.
 * Envoyé à Gemini UNIQUEMENT si l'utilisateur l'a activé dans Réglages → Système & IA
 * (désactivé par défaut) : fatigue 72 h des muscles sollicités et dernière charge de
 * chaque exercice récent. Aucun nom, aucune date de naissance, aucun poids de corps.
 */
import { MUSCLE_GROUPS } from '../types/workout';
import type { CopilotReadonlyAdapter } from './readonly-adapter';

/** Fenêtre des charges retenues et nombre maximal d'exercices. */
export const CONTEXT_DAYS = 60;
export const CONTEXT_MAX_EXERCISES = 25;

const day = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit' });
const kg = (v: number) => `${Math.round(v * 100) / 100}`.replace('.', ',');

export async function buildCompactContext(adapter: CopilotReadonlyAdapter, now: number = Date.now()): Promise<string> {
  const [fatigue, workouts, exercises] = await Promise.all([adapter.getMuscleFatigue(now), adapter.listFinishedWorkouts(), adapter.listExercises()]);
  const tired = MUSCLE_GROUPS.filter((m) => fatigue[m].percent >= 20)
    .sort((a, b) => fatigue[b].percent - fatigue[a].percent)
    .map((m) => `${m} ${fatigue[m].percent} %`);

  const recent = workouts.filter((w) => w.startedAt >= now - CONTEXT_DAYS * 86_400_000);
  const startedAt = new Map(recent.map((w) => [w.id, w.startedAt]));
  const sets = (await adapter.listSetsForWorkouts(recent.map((w) => w.id))).filter((s) => s.completed);
  const modeOf = new Map(exercises.map((e) => [e.id, e.trackingMode]));
  const last = new Map<string, { at: number; load: number; text: string }>();
  for (const s of sets) {
    const at = startedAt.get(s.workoutId) ?? 0;
    const mode = modeOf.get(s.exerciseId);
    if (!mode || mode === 'timed') continue;
    const load = mode === 'weighted' ? s.weightKg : s.addedWeightKg;
    const text = mode === 'weighted' ? `${kg(s.weightKg)} kg × ${s.reps}` : `PDC${s.addedWeightKg > 0 ? ` +${kg(s.addedWeightKg)} kg` : ''} × ${s.reps}`;
    const prev = last.get(s.exerciseId);
    // Séance la plus récente ; dans une même séance, la série la plus lourde.
    if (!prev || at > prev.at || (at === prev.at && load > prev.load)) last.set(s.exerciseId, { at, load, text });
  }
  const loads = [...last.entries()]
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, CONTEXT_MAX_EXERCISES)
    .map(([id, v]) => `${id}: ${v.text} (${day.format(v.at)})`);

  return [`Fatigue 72 h : ${tired.length ? tired.join(', ') : 'aucun muscle au-dessus de 20 %'}.`, `Dernières charges : ${loads.length ? loads.join(' ; ') : 'aucune'}.`].join('\n');
}
