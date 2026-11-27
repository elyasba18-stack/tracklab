import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Flag, Play, Plus } from 'lucide-react';
import {
  addExercise,
  addSet,
  deleteSet,
  finishWorkout,
  getActiveWorkout,
  getCompletedSetsForExercise,
  getExercises,
  getLastPerformance,
  getSetsForWorkout,
  startWorkout,
  updateSet,
} from '../db/database';
import type { AppSettings, Exercise, ExerciseCategory, TrackingMode, WorkoutSet } from '../types/workout';
import {
  completedSetCount,
  defaultSetValues,
  formatDuration,
  formatKg,
  formatSetSummary,
  groupSetsByExercise,
  tonnageByExercise,
  totalVolume,
} from '../utils/metrics';
import { markRecordSets, type RecordKind } from '../utils/progression';
import { ExercisePicker } from '../components/ExercisePicker';
import { SetLoggerRow, useTwoStepConfirm } from '../components/SetLoggerRow';
import { startRestTimer, stopRestTimer } from '../components/RestTimer';
import { useMuscleFatigue } from '../components/MuscleMapSVG';

const EMPTY_SETS: WorkoutSet[] = [];

const TRACKING_BY_CATEGORY: Record<ExerciseCategory, TrackingMode> = {
  machine: 'weight-reps',
  'free-weight': 'weight-reps',
  bodyweight: 'reps',
  cardio: 'duration',
};

function useNow(intervalMs: number, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs, active]);
  return now;
}

export function WorkoutActiveView({ settings }: { settings: AppSettings }) {
  // undefined = chargement, null = aucune séance en cours
  const workout = useLiveQuery(async () => (await getActiveWorkout()) ?? null, []);
  const exercises = useLiveQuery(getExercises, []);
  const sets =
    useLiveQuery(async () => (workout ? getSetsForWorkout(workout.id) : EMPTY_SETS), [workout?.id]) ?? EMPTY_SETS;

  const [pickerOpen, setPickerOpen] = useState(false);
  const finishConfirm = useTwoStepConfirm();
  const now = useNow(1000, Boolean(workout));
  const fatigue = useMuscleFatigue();

  const exerciseById = useMemo(() => new Map((exercises ?? []).map((e) => [e.id, e])), [exercises]);
  const groups = useMemo(() => groupSetsByExercise(sets), [sets]);
  const tonnage = useMemo(() => tonnageByExercise(sets), [sets]);
  const groupKey = groups.map((g) => g.exerciseId).join('|');

  const previous = useLiveQuery(async () => {
    const result = new Map<string, WorkoutSet[]>();
    if (!workout) return result;
    for (const id of groupKey ? groupKey.split('|') : []) {
      result.set(id, await getLastPerformance(id, workout.id));
    }
    return result;
  }, [groupKey, workout?.id]);

  // Records : historique complet + séries validées de la séance, re-évalué à chaque validation.
  const completedByExercise = useLiveQuery(async () => {
    const result = new Map<string, WorkoutSet[]>();
    for (const id of groupKey ? groupKey.split('|') : []) result.set(id, await getCompletedSetsForExercise(id));
    return result;
  }, [groupKey]);
  const recordSets = useMemo(() => {
    const result = new Map<string, RecordKind[]>();
    for (const [id, list] of completedByExercise ?? []) {
      const tracking = exerciseById.get(id)?.tracking ?? 'weight-reps';
      for (const [setId, kinds] of markRecordSets(list, tracking)) result.set(setId, kinds);
    }
    return result;
  }, [completedByExercise, exerciseById]);

  if (workout === undefined) return <section className="view" />;

  if (workout === null) {
    return (
      <section className="view">
        <header className="view-header">
          <h1 className="title">Séance</h1>
        </header>
        <div className="panel empty">
          <p className="muted">Aucune séance en cours.</p>
          <button type="button" className="btn btn-primary btn-block" onClick={() => void startWorkout()}>
            <Play size={20} />
            Démarrer une séance
          </button>
        </div>
      </section>
    );
  }

  const workoutId = workout.id;
  const trackingOf = (exerciseId: string): TrackingMode => exerciseById.get(exerciseId)?.tracking ?? 'weight-reps';

  async function handlePick(exercise: Exercise) {
    setPickerOpen(false);
    const existing = groups.find((g) => g.exerciseId === exercise.id);
    if (existing) return; // déjà dans la séance : on garde la liste en l'état
    const prev = await getLastPerformance(exercise.id, workoutId);
    const first = prev[0];
    await addSet(workoutId, exercise.id, first ?? defaultSetValues(exercise.tracking));
  }

  async function handleCreate(name: string, category: ExerciseCategory) {
    const exercise = await addExercise({ name, category, muscles: [], tracking: TRACKING_BY_CATEGORY[category] });
    await handlePick(exercise);
  }

  async function handleAddSet(exerciseId: string, groupSets: WorkoutSet[]) {
    const source = groupSets[groupSets.length - 1] ?? previous?.get(exerciseId)?.[groupSets.length];
    await addSet(workoutId, exerciseId, source ?? defaultSetValues(trackingOf(exerciseId)));
  }

  async function handleToggle(set: WorkoutSet) {
    const completed = !set.completed;
    await updateSet(set.id, { completed });
    if (completed) startRestTimer(settings.restSeconds);
  }

  async function handleFinish() {
    stopRestTimer();
    await finishWorkout(workoutId);
  }

  const elapsedSec = Math.floor((now - workout.startedAt) / 1000);

  return (
    <section className="view">
      <header className="session-head">
        <div className="session-bar">
          <span className="eyebrow">Séance en cours</span>
          <button
            type="button"
            className={`btn ${finishConfirm.armed ? 'btn-warn' : 'btn-tinted'}`}
            onClick={() => finishConfirm.trigger(() => void handleFinish())}
          >
            <Flag size={18} />
            {finishConfirm.armed ? 'Confirmer' : 'Terminer'}
          </button>
        </div>
        <span className="session-clock num">{formatDuration(elapsedSec)}</span>
        <div className="stats">
          <div>
            <div className="stat-value num">{formatKg(totalVolume(sets))} kg</div>
            <div className="stat-label">Volume</div>
          </div>
          <div>
            <div className="stat-value num">{completedSetCount(sets)}</div>
            <div className="stat-label">Séries validées</div>
          </div>
        </div>
      </header>

      {groups.map((group) => {
        const exercise = exerciseById.get(group.exerciseId);
        const tracking = trackingOf(group.exerciseId);
        const prev = previous?.get(group.exerciseId) ?? [];
        const exTonnage = tonnage.get(group.exerciseId) ?? 0;
        return (
          <article key={group.exerciseId} className="panel">
            <header className="exercise-head">
              <h2 className="exercise-name">{exercise?.name ?? 'Exercice inconnu'}</h2>
              {exTonnage > 0 && <span className="muted num">{formatKg(exTonnage)} kg</span>}
            </header>
            <p className="exercise-prev num">
              {prev.length > 0
                ? `Dernière fois : ${prev.map((s) => formatSetSummary(s, tracking)).join(' · ')}`
                : 'Première fois sur cet exercice'}
            </p>
            {group.sets.map((set, i) => (
              <SetLoggerRow
                key={set.id}
                set={set}
                index={i}
                tracking={tracking}
                previous={prev[i]}
                records={recordSets.get(set.id)}
                onChange={(patch) => void updateSet(set.id, patch)}
                onToggleComplete={() => void handleToggle(set)}
                onDelete={() => void deleteSet(set.id)}
              />
            ))}
            <div className="exercise-foot">
              <button type="button" className="btn btn-ghost btn-block" onClick={() => void handleAddSet(group.exerciseId, group.sets)}>
                <Plus size={20} />
                Série
              </button>
            </div>
          </article>
        );
      })}

      <button type="button" className="btn btn-primary btn-block" onClick={() => setPickerOpen(true)} disabled={!exercises}>
        <Plus size={20} />
        Ajouter un exercice
      </button>

      {pickerOpen && exercises && (
        <ExercisePicker
          exercises={exercises}
          fatigue={fatigue}
          onPick={(e) => void handlePick(e)}
          onCreate={(name, category) => void handleCreate(name, category)}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </section>
  );
}
