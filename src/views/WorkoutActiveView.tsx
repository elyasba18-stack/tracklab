import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, Check, Flag, Play, Plus, Sparkles, Sun, Trash2, X } from 'lucide-react';
import {
  addExercise,
  addSet,
  deleteSet,
  deleteTemplate,
  finishWorkout,
  getActiveWorkout,
  getCompletedSetsForExercise,
  getEffectiveBodyweight,
  getExercises,
  getLastPerformance,
  getSetsForWorkout,
  getTemplate,
  getTemplates,
  saveSettings,
  startWorkout,
  startWorkoutFromTemplate,
  updateSet,
} from '../db/database';
import { DEFAULT_MODE_BY_CATEGORY } from '../db/seed';
import {
  ENVIRONMENT_LABELS,
  TEMPLATE_ENVIRONMENTS,
  type AppSettings,
  type Exercise,
  type ExerciseCategory,
  type SetPatch,
  type TemplateEnvironment,
  type TemplateItem,
  type TrackingMode,
  type WorkoutSet,
  type WorkoutTemplate,
} from '../types/workout';
import {
  completedSetCount,
  DEFAULT_BODYWEIGHT_KG,
  defaultSetValues,
  formatDistance,
  formatDuration,
  formatKg,
  formatSetSummary,
  groupSetsByExercise,
  tonnageByExercise,
  totalVolume,
  type VolumeContext,
} from '../utils/metrics';
import { markRecordSets, type RecordKind } from '../utils/progression';
import { ExercisePicker } from '../components/ExercisePicker';
import { SetLoggerRow, useTwoStepConfirm } from '../components/SetLoggerRow';
import { startRestTimer, stopRestTimer } from '../components/RestTimer';
import { useMuscleFatigue } from '../components/MuscleMapSVG';
import { copilotReadonlyAdapter } from '../copilot/readonly-adapter';
import {
  buildSessionSuggestions,
  buildTemplateWarnings,
  planSuggestion,
  type CopilotSuggestion,
} from '../copilot/analyzer';

const EMPTY_SETS: WorkoutSet[] = [];

type WakeLockStatus = 'active' | 'off' | 'unsupported' | 'denied';

/**
 * Mode salle (V6) : garde l'écran allumé pendant la séance (Screen Wake Lock API).
 * Le navigateur libère le verrou quand l'app passe en arrière-plan ; il est
 * ré-acquis automatiquement au retour au premier plan.
 */
function useWakeLock(enabled: boolean): WakeLockStatus {
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  const [status, setStatus] = useState<WakeLockStatus>(supported ? 'off' : 'unsupported');

  useEffect(() => {
    if (!supported || !enabled) {
      setStatus(supported ? 'off' : 'unsupported');
      return;
    }
    let sentinel: WakeLockSentinel | null = null;
    let disposed = false;

    const acquire = async () => {
      if (document.visibilityState !== 'visible' || (sentinel && !sentinel.released)) return;
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (disposed) {
          void lock.release();
          return;
        }
        sentinel = lock;
        setStatus('active');
        lock.addEventListener('release', () => {
          if (!disposed) setStatus('off');
        });
      } catch {
        if (!disposed) setStatus('denied'); // économie d'énergie, onglet non visible…
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void acquire();
    };

    void acquire();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      void sentinel?.release();
    };
  }, [enabled, supported]);

  return status;
}

/** Retour haptique léger (si la vibration est activée dans Réglages). */
function haptic(enabled: boolean, pattern: number | number[]): void {
  if (enabled && 'vibrate' in navigator) navigator.vibrate(pattern);
}

const WAKE_LABELS: Record<WakeLockStatus, string> = {
  active: 'Écran maintenu allumé',
  off: 'Verrouillage automatique',
  unsupported: 'Non pris en charge par ce navigateur',
  denied: 'Refusé (économie d’énergie ?)',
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

/** « 3 × 8–12 reps · repos 1:30 », « 6 × 100 m · repos 2:00 », « 3 × 0:45 · repos 0:30 ». */
function formatTarget(item: TemplateItem): string {
  let target: string;
  if (item.distanceMeters) target = formatDistance(item.distanceMeters);
  else if (item.durationSec) target = formatDuration(item.durationSec);
  else if (item.repsMin && item.repsMax && item.repsMin !== item.repsMax) target = `${item.repsMin}–${item.repsMax} reps`;
  else target = `${item.repsMax ?? item.repsMin ?? '?'} reps`;
  return `Objectif ${item.sets} × ${target} · repos ${formatDuration(item.restSec)}`;
}

// ───────────────────────────── Choix du modèle ─────────────────────────────

interface TemplateRowProps {
  template: WorkoutTemplate;
  warning: CopilotSuggestion | undefined;
  alternativeName: string | undefined;
  onStart: (templateId: string) => void;
}

function TemplateRow({ template, warning, alternativeName, onStart }: TemplateRowProps) {
  const confirm = useTwoStepConfirm();
  const [warningOpen, setWarningOpen] = useState(false);
  return (
    <li className="template-item">
      <div className="template-row">
        <button
          type="button"
          className="list-row"
          aria-expanded={warning ? warningOpen : undefined}
          onClick={() => (warning ? setWarningOpen((open) => !open) : onStart(template.id))}
        >
          <span className="list-row-main">
            <span className="list-row-title">{template.name}</span>
            <span className="list-row-sub num">
              {template.estimatedMinutes} min · {template.items.length} exercice{template.items.length > 1 ? 's' : ''}
              {template.isCustom ? ' · personnel' : ''}
            </span>
          </span>
          {warning ? (
            <span className="fatigue-badge" aria-label="Alerte de fatigue">
              <AlertTriangle size={14} aria-hidden="true" />
              Fatigue
            </span>
          ) : (
            <Play size={18} className="accent" aria-hidden="true" />
          )}
        </button>
        {template.isCustom && (
          <button
            type="button"
            className={`icon-btn ${confirm.armed ? 'icon-btn--danger' : 'icon-btn--plain'}`}
            onClick={() => confirm.trigger(() => void deleteTemplate(template.id))}
            aria-label={confirm.armed ? 'Confirmer la suppression' : `Supprimer le modèle ${template.name}`}
          >
            <Trash2 size={18} />
          </button>
        )}
      </div>
      {warning && warningOpen && (
        <div className="copilot-inline" role="alert">
          <p className="copilot-eyebrow">
            <Sparkles size={13} aria-hidden="true" /> Copilote · local
          </p>
          <p className="copilot-message">{warning.message}</p>
          <div className="copilot-actions">
            {warning.alternativeTemplateId && alternativeName && (
              <button type="button" className="btn btn-primary btn-compact" onClick={() => onStart(warning.alternativeTemplateId!)}>
                Démarrer « {alternativeName} »
              </button>
            )}
            <button type="button" className="btn btn-warn btn-compact" onClick={() => onStart(template.id)}>
              Démarrer quand même
            </button>
            <button type="button" className="btn btn-ghost btn-compact" onClick={() => setWarningOpen(false)}>
              Annuler
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function StartScreen() {
  const templates = useLiveQuery(getTemplates, []);
  const warnings = useLiveQuery(() => buildTemplateWarnings(copilotReadonlyAdapter), []);
  const [environment, setEnvironment] = useState<TemplateEnvironment | null>(null);
  const visible = (templates ?? []).filter((t) => environment === null || t.environment === environment);

  return (
    <section className="view">
      <header className="view-header">
        <h1 className="title">Séance</h1>
      </header>

      <button type="button" className="btn btn-primary btn-block" onClick={() => void startWorkout()}>
        <Play size={20} />
        Séance libre
      </button>

      <div className="section">
        <h2 className="section-title">Modèles</h2>
        <div className="segmented" role="group" aria-label="Environnement">
          <button type="button" className="segment" aria-pressed={environment === null} onClick={() => setEnvironment(null)}>
            Tous
          </button>
          {TEMPLATE_ENVIRONMENTS.map((env) => (
            <button key={env} type="button" className="segment" aria-pressed={environment === env} onClick={() => setEnvironment(env)}>
              {ENVIRONMENT_LABELS[env]}
            </button>
          ))}
        </div>
        <ul className="panel list">
          {visible.map((t) => (
            <TemplateRow
              key={t.id}
              template={t}
              warning={warnings?.get(t.id)}
              alternativeName={templates?.find((other) => other.id === warnings?.get(t.id)?.alternativeTemplateId)?.name}
              onStart={(id) => void startWorkoutFromTemplate(id)}
            />
          ))}
          {templates && visible.length === 0 && <li className="list-empty muted">Aucun modèle pour cet environnement.</li>}
        </ul>
        <p className="section-note">
          Les séries prévues sont pré-remplies avec votre dernière performance. Enregistrez une séance terminée comme
          modèle depuis l'Historique.
        </p>
      </div>
    </section>
  );
}

// ───────────────────────────── Copilote (validation humaine) ─────────────────────────────

type CopilotDecision = 'applied' | 'dismissed';
const decisionKey = (workoutId: string) => `tracklab.copilot.${workoutId}`;

function readDecisions(workoutId: string): Record<string, CopilotDecision> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(decisionKey(workoutId)) ?? '{}');
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, CopilotDecision>) : {};
  } catch {
    return {};
  }
}

/** Décisions de l'utilisateur par suggestion, mémorisées pour la séance en cours. */
function useCopilotDecisions(workoutId: string | undefined) {
  const [decisions, setDecisions] = useState<Record<string, CopilotDecision>>({});
  useEffect(() => setDecisions(workoutId ? readDecisions(workoutId) : {}), [workoutId]);
  const decide = (id: string, decision: CopilotDecision) => {
    if (!workoutId) return;
    const next = { ...readDecisions(workoutId), [id]: decision };
    localStorage.setItem(decisionKey(workoutId), JSON.stringify(next));
    setDecisions(next);
  };
  return { decisions, decide };
}

interface SuggestionCardProps {
  item: CopilotSuggestion;
  applied: boolean;
  onApply: () => void;
  onDismiss: () => void;
}

function SuggestionCard({ item, applied, onApply, onDismiss }: SuggestionCardProps) {
  return (
    <article className="panel copilot-card" aria-label={item.title}>
      <div className="copilot-head">
        <p className="copilot-eyebrow">
          <Sparkles size={13} aria-hidden="true" /> Copilote · local
        </p>
        <button type="button" className="icon-btn icon-btn--plain" onClick={onDismiss} aria-label="Ignorer cette suggestion">
          <X size={18} />
        </button>
      </div>
      <h2 className="copilot-title">{item.title}</h2>
      <p className="copilot-message num">{item.message}</p>
      <div className="copilot-actions">
        {applied ? (
          <span className="copilot-applied">
            <Check size={16} strokeWidth={3} aria-hidden="true" /> Appliqué aux séries restantes
          </span>
        ) : (
          <>
            {item.target && (
              <button type="button" className="btn btn-primary btn-compact" onClick={onApply}>
                Appliquer cette séance
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-compact" onClick={onDismiss}>
              Ignorer
            </button>
          </>
        )}
      </div>
    </article>
  );
}

// ───────────────────────────── Séance en cours ─────────────────────────────

export function WorkoutActiveView({ settings }: { settings: AppSettings }) {
  // undefined = chargement, null = aucune séance en cours
  const workout = useLiveQuery(async () => (await getActiveWorkout()) ?? null, []);
  const exercises = useLiveQuery(getExercises, []);
  const sets =
    useLiveQuery(async () => (workout ? getSetsForWorkout(workout.id) : EMPTY_SETS), [workout?.id]) ?? EMPTY_SETS;
  const template = useLiveQuery(
    async () => (workout?.templateId ? ((await getTemplate(workout.templateId)) ?? null) : null),
    [workout?.templateId],
  );
  const bodyweightKg = useLiveQuery(getEffectiveBodyweight, []) ?? DEFAULT_BODYWEIGHT_KG;

  const [pickerOpen, setPickerOpen] = useState(false);
  const finishConfirm = useTwoStepConfirm();
  const { decisions, decide } = useCopilotDecisions(workout?.id);
  const wakeLock = useWakeLock(Boolean(workout) && settings.keepScreenOn);
  const now = useNow(1000, Boolean(workout));
  const fatigue = useMuscleFatigue();

  const exerciseById = useMemo(() => new Map((exercises ?? []).map((e) => [e.id, e])), [exercises]);
  const modeOf = useMemo(
    () =>
      (exerciseId: string): TrackingMode =>
        exerciseById.get(exerciseId)?.trackingMode ?? 'weighted',
    [exerciseById],
  );
  const volumeCtx: VolumeContext = useMemo(() => ({ modeOf, bodyweightKg }), [modeOf, bodyweightKg]);
  const groups = useMemo(() => groupSetsByExercise(sets), [sets]);
  const tonnage = useMemo(() => tonnageByExercise(sets, volumeCtx), [sets, volumeCtx]);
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
      for (const [setId, kinds] of markRecordSets(list, modeOf(id), bodyweightKg)) result.set(setId, kinds);
    }
    return result;
  }, [completedByExercise, modeOf, bodyweightKg]);

  // Copilote : lecture seule via l'adaptateur ; rien n'est appliqué sans clic.
  const suggestions = useLiveQuery(
    async () => (groupKey ? buildSessionSuggestions(copilotReadonlyAdapter, groupKey.split('|')) : []),
    [groupKey],
  );

  if (workout === undefined) return <section className="view" />;
  if (workout === null) return <StartScreen />;

  const workoutId = workout.id;
  const itemFor = (exerciseId: string): TemplateItem | undefined =>
    template?.items.find((item) => item.exerciseId === exerciseId);
  const restFor = (exerciseId: string): number => itemFor(exerciseId)?.restSec ?? settings.restSeconds;

  async function handlePick(exercise: Exercise) {
    setPickerOpen(false);
    if (groups.some((g) => g.exerciseId === exercise.id)) return; // déjà dans la séance
    const prev = await getLastPerformance(exercise.id, workoutId);
    await addSet(workoutId, exercise.id, prev[0] ?? defaultSetValues(exercise.trackingMode, exercise.tracksDistance));
  }

  async function handleCreate(name: string, category: ExerciseCategory) {
    const exercise = await addExercise({ name, category, muscles: [], trackingMode: DEFAULT_MODE_BY_CATEGORY[category] });
    await handlePick(exercise);
  }

  async function handleAddSet(exercise: Exercise | undefined, exerciseId: string, groupSets: WorkoutSet[]) {
    const source = groupSets[groupSets.length - 1] ?? previous?.get(exerciseId)?.[groupSets.length];
    await addSet(
      workoutId,
      exerciseId,
      source ?? defaultSetValues(exercise?.trackingMode ?? 'weighted', exercise?.tracksDistance ?? false),
    );
  }

  async function handleToggle(set: WorkoutSet, patch: SetPatch = {}) {
    const completed = !set.completed;
    await updateSet(set.id, { ...patch, completed });
    if (!completed) return;
    startRestTimer(restFor(set.exerciseId));
    // Retour haptique : bref à la validation, double si la série bat un record.
    const marks = markRecordSets(await getCompletedSetsForExercise(set.exerciseId), modeOf(set.exerciseId), bodyweightKg);
    haptic(settings.vibration, marks.has(set.id) ? [12, 60, 12] : 10);
  }

  /** Exécuté uniquement sur clic « Appliquer cette séance » : pré-remplit les séries non validées. */
  async function handleApply(item: CopilotSuggestion) {
    const plan = planSuggestion(item, sets);
    if (plan.length > 0) {
      for (const step of plan) await updateSet(step.setId, step.patch);
    } else if (item.exerciseId && item.target) {
      const last = [...sets].reverse().find((s) => s.exerciseId === item.exerciseId);
      await addSet(workoutId, item.exerciseId, { ...(last ?? {}), ...item.target });
    }
    decide(item.id, 'applied');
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
          <span className="eyebrow">{template ? template.name : 'Séance libre'}</span>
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
            <div className="stat-value num">{formatKg(totalVolume(sets, volumeCtx))} kg</div>
            <div className="stat-label">Volume</div>
          </div>
          <div>
            <div className="stat-value num">
              {completedSetCount(sets)}
              <span className="muted"> / {sets.length}</span>
            </div>
            <div className="stat-label">Séries validées</div>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.keepScreenOn}
          className="wake-toggle"
          disabled={wakeLock === 'unsupported'}
          onClick={() => void saveSettings({ ...settings, keepScreenOn: !settings.keepScreenOn })}
        >
          <Sun size={18} aria-hidden="true" className={wakeLock === 'active' ? 'wake-icon--on' : undefined} />
          <span className="wake-text">
            <span className="wake-title">Mode salle · écran actif</span>
            <span className="wake-sub">{settings.keepScreenOn ? WAKE_LABELS[wakeLock] : 'Désactivé'}</span>
          </span>
          <span className="switch" aria-hidden="true" />
        </button>
      </header>

      {(suggestions ?? [])
        .filter((item) => decisions[item.id] !== 'dismissed')
        .map((item) => (
          <SuggestionCard
            key={item.id}
            item={item}
            applied={decisions[item.id] === 'applied'}
            onApply={() => void handleApply(item)}
            onDismiss={() => decide(item.id, 'dismissed')}
          />
        ))}

      {groups.map((group) => {
        const exercise = exerciseById.get(group.exerciseId);
        const mode = modeOf(group.exerciseId);
        const prev = previous?.get(group.exerciseId) ?? [];
        const exTonnage = tonnage.get(group.exerciseId) ?? 0;
        const item = itemFor(group.exerciseId);
        const nextId = group.sets.find((s) => !s.completed)?.id;
        return (
          <article key={group.exerciseId} className="panel">
            <header className="exercise-head">
              <h2 className="exercise-name">{exercise?.name ?? 'Exercice inconnu'}</h2>
              {exTonnage > 0 && <span className="muted num">{formatKg(exTonnage)} kg</span>}
            </header>
            {item && <p className="exercise-target num">{formatTarget(item)}</p>}
            <p className="exercise-prev num">
              {prev.length > 0
                ? `Dernière fois : ${prev.map((s) => formatSetSummary(s, mode)).join(' · ')}`
                : 'Première fois sur cet exercice'}
            </p>
            {group.sets.map((set, i) => (
              <SetLoggerRow
                key={set.id}
                set={set}
                index={i}
                mode={mode}
                tracksDistance={exercise?.tracksDistance ?? false}
                previous={prev[i]}
                isNext={set.id === nextId}
                bodyweightKg={bodyweightKg}
                records={recordSets.get(set.id)}
                onChange={(patch) => void updateSet(set.id, patch)}
                onToggleComplete={(patch) => void handleToggle(set, patch)}
                onDelete={() => void deleteSet(set.id)}
              />
            ))}
            <div className="exercise-foot">
              <button
                type="button"
                className="btn btn-ghost btn-block"
                onClick={() => void handleAddSet(exercise, group.exerciseId, group.sets)}
              >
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
