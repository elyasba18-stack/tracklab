/**
 * Mode Question (V9) — réponses calculées LOCALEMENT, en lecture seule, à partir de
 * l'adaptateur gelé (readonly-adapter.ts) : séances, fatigue 72 h, records, poids de corps.
 * Aucune écriture, aucun réseau : les données ne quittent jamais l'appareil (Gemini ne
 * reçoit au plus que la question pour la comprendre, jamais ces données).
 */
import { muscleDisplayLabel, type MuscleGroup, type WorkoutSet, MUSCLE_PARENTS, parentOf } from '../types/workout';
import { FATIGUE_STATUS_LABELS } from '../utils/muscleFatigue';
import { formatChrono, formatDistance, formatDuration, formatKg, formatSetSummary } from '../utils/metrics';
import { recordLabel, type RecordKind } from '../utils/progression';
import { startOfWeek } from '../utils/cycle';
import { formatChange, weeklyTraining } from '../utils/weekly';
import type { CopilotQuestion } from './actions';
import type { CopilotReadonlyAdapter } from './readonly-adapter';

export interface CopilotAnswer {
  title: string;
  lines: string[];
}

const dateFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const hoursAgo = (t: number, now: number) => Math.max(0, Math.round((now - t) / 3_600_000));
const agoText = (t: number, now: number) => {
  const h = hoursAgo(t, now);
  return h < 1 ? 'il y a moins d’une heure' : h < 48 ? `il y a ${h} h` : `il y a ${Math.round(h / 24)} jours`;
};

function formatRecordValue(kind: RecordKind, value: number): string {
  switch (kind) {
    case 'maxReps':
      return `${value} réps`;
    case 'maxDuration':
      return formatDuration(value);
    case 'bestTime':
      return formatChrono(value);
    default:
      return `${formatKg(Math.round(value * 10) / 10)} kg`;
  }
}

/** Répond à une question comprise, à partir de l'état courant (lecture seule). */
export async function answerQuestion(question: CopilotQuestion, adapter: CopilotReadonlyAdapter, now: number = Date.now()): Promise<CopilotAnswer> {
  const exercises = await adapter.listExercises();
  const exercise = question.exerciseId ? exercises.find((e) => e.id === question.exerciseId) : undefined;

  switch (question.intent) {
    case 'fatigue': {
      const fatigue = await adapter.getMuscleFatigue(now);
      if (question.muscle) {
        // V12 : le groupe entier, faisceau par faisceau (« Épaules » → antérieur, latéral, postérieur).
        const parent = MUSCLE_PARENTS.find((p) => p.id === parentOf(question.muscle!))!;
        const heads = parent.muscles.map((m) => [m, fatigue[m]] as const);
        const worst = Math.max(...heads.map(([, f]) => f.percent));
        const last = Math.max(0, ...heads.map(([, f]) => f.lastWorkedAt ?? 0));
        return {
          title: `${parent.label} : jusqu'à ${worst} %`,
          lines: [
            ...heads.map(([m, f]) => `${muscleDisplayLabel(m)} : ${f.percent} % · ${FATIGUE_STATUS_LABELS[f.status]}.`),
            last > 0 ? `Dernière sollicitation ${agoText(last, now)}.` : 'Pas sollicité ces 7 derniers jours.',
          ],
        };
      }
      const tired = (Object.entries(fatigue) as Array<[MuscleGroup, (typeof fatigue)[MuscleGroup]]>)
        .filter(([, f]) => f.percent >= 30)
        .sort((a, b) => b[1].percent - a[1].percent);
      if (tired.length === 0) return { title: 'Aucun muscle fatigué', lines: ['Tous les groupes musculaires sont récupérés (moins de 30 %).'] };
      return {
        title: `${tired.length} muscle${tired.length > 1 ? 's' : ''} encore fatigué${tired.length > 1 ? 's' : ''}`,
        lines: tired.slice(0, 6).map(([m, f]) => `${muscleDisplayLabel(m)} : ${f.percent} % · ${FATIGUE_STATUS_LABELS[f.status].toLowerCase()}`),
      };
    }

    case 'sessions-week': {
      const workouts = await adapter.listFinishedWorkouts();
      const monday = startOfWeek(now);
      const thisWeek = workouts.filter((w) => w.startedAt >= monday && w.startedAt <= now).length;
      const lastWeek = workouts.filter((w) => w.startedAt >= monday - 7 * 86_400_000 && w.startedAt < monday).length;
      return {
        title: `${thisWeek} séance${thisWeek > 1 ? 's' : ''} cette semaine`,
        lines: [`Semaine passée : ${lastWeek} séance${lastWeek > 1 ? 's' : ''}.`],
      };
    }

    case 'last-performance': {
      if (!exercise) return unknownAnswer('Précisez le nom de l’exercice dans la question.');
      const history = await adapter.getExerciseHistory(exercise.id);
      const last = [...history].sort((a, b) => b.workout.startedAt - a.workout.startedAt).find((s) => s.sets.some((x) => x.completed));
      if (!last) return { title: exercise.name, lines: ['Aucune série enregistrée pour cet exercice.'] };
      const done = last.sets.filter((s) => s.completed);
      const summaries = done.map((s) => formatSetSummary(s, exercise.trackingMode));
      const best = exercise.trackingMode === 'weighted' ? Math.max(...done.map((s) => s.weightKg)) : null;
      return {
        title: best !== null ? `${exercise.name} : ${formatKg(best)} kg` : exercise.name,
        lines: [`Le ${dateFmt.format(last.workout.startedAt)} : ${summaries.join(' · ')}.`],
      };
    }

    case 'personal-record': {
      if (!exercise) return unknownAnswer('Précisez le nom de l’exercice dans la question.');
      const records = await adapter.getPersonalRecords(exercise.id);
      if (records.length === 0) return { title: exercise.name, lines: ['Pas encore de record pour cet exercice.'] };
      return {
        title: `Records · ${exercise.name}`,
        lines: records.map(
          (r) =>
            `${recordLabel(r.kind, exercise.trackingMode)}${r.distanceMeters ? ` (${formatDistance(r.distanceMeters)})` : ''} : ${formatRecordValue(r.kind, r.value)}`,
        ),
      };
    }

    case 'last-session': {
      const workouts = [...(await adapter.listFinishedWorkouts())].sort((a, b) => b.startedAt - a.startedAt);
      const last = workouts[0];
      if (!last) return { title: 'Aucune séance', lines: ['Le Carnet est vide pour le moment.'] };
      const sets = (await adapter.listSetsForWorkouts([last.id])).filter((s) => s.completed);
      const names = [...new Set(sets.map((s) => exercises.find((e) => e.id === s.exerciseId)?.name).filter(Boolean))];
      return {
        title: last.title ?? `Séance du ${dateFmt.format(last.startedAt)}`,
        lines: [
          `${dateFmt.format(last.startedAt)} · ${sets.length} série${sets.length > 1 ? 's' : ''}${names.length ? ` · ${names.slice(0, 4).join(', ')}` : ''}.`,
          ...(last.sessionNote ? [`Bilan : ${last.sessionNote}`] : []),
        ],
      };
    }

    case 'weekly-summary': {
      const workouts = await adapter.listFinishedWorkouts();
      const sets = await adapter.listSetsForWorkouts(workouts.map((w) => w.id));
      const overrides = new Map(workouts.map((w) => [w.id, w.muscleOverrides] as const));
      const week = weeklyTraining(
        sets as WorkoutSet[],
        new Map(exercises.map((e) => [e.id, e])),
        await adapter.getEffectiveBodyweight(),
        now,
        (set) => overrides.get(set.workoutId)?.[set.exerciseId],
      );
      return {
        title: `${week.sets} série${week.sets > 1 ? 's' : ''} cette semaine`,
        lines: [
          `Vs semaine passée : ${formatChange(week.setsChangePct)}.`,
          `Charges (max estimé) : ${formatChange(week.loadChangePct)}.`,
          week.lagging ? `À travailler : ${muscleDisplayLabel(week.lagging.muscle)} (${week.lagging.sets.toLocaleString('fr-FR')} série${week.lagging.sets > 1 ? 's' : ''}).` : 'Aucune série cette semaine.',
        ],
      };
    }

    case 'bodyweight': {
      const metrics = [...(await adapter.getBodyMetrics())].sort((a, b) => b.date.localeCompare(a.date));
      const last = metrics[0];
      if (!last) return { title: 'Poids de corps', lines: ['Aucune mesure : ajoutez-en une dans Progression.'] };
      const trend = await adapter.getBodyweightTrend();
      const smooth = trend[trend.length - 1];
      return {
        title: `${formatKg(last.weightKg)} kg`,
        lines: [`Dernière pesée : ${last.date.split('-').reverse().join('/')}.`, ...(smooth ? [`Moyenne sur 7 jours : ${formatKg(Math.round(smooth.average * 10) / 10)} kg.`] : [])],
      };
    }

    default:
      return unknownAnswer();
  }
}

function unknownAnswer(hint?: string): CopilotAnswer {
  return {
    title: 'Question non reconnue',
    lines: [
      hint ?? 'Je peux répondre sur : muscles fatigués, séances de la semaine, dernière charge ou record sur un exercice, dernière séance, bilan de la semaine, poids de corps.',
    ],
  };
}
