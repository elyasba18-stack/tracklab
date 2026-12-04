import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Activity, AlertTriangle, BookmarkPlus, Copy, Flag, LayoutTemplate, Link2, Pencil, Play, Plus, Sparkles, Sun, Trash2, Unlink } from 'lucide-react';
import {
  addSet,
  deleteSet,
  deleteTemplate,
  finishWorkout,
  getActiveWorkout,
  getCompletedSetsForExercise,
  getEffectiveBodyweight,
  getExercisePrefs,
  saveExercisePref,
  getExercises,
  getLastPerformance,
  getSetsForWorkout,
  getTemplate,
  getTemplates,
  saveSettings,
  saveWorkoutAsTemplate,
  setWorkoutSupersets,
  startWorkout,
  startWorkoutFromTemplate,
  updateSet,
} from '../db/database';
import {
  ENVIRONMENT_LABELS,
  TEMPLATE_ENVIRONMENTS,
  type AppSettings,
  type Exercise,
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
  groupSetsByExercise,
} from '../utils/metrics';
import { markRecordSets, type RecordKind } from '../utils/progression';
import { effectiveRestSec } from '../utils/cycle';
import { decideAfterSet } from '../utils/restFlow';
import type { ExercisePref } from '../types/workout';
import { ExercisePicker } from '../components/ExercisePicker';
import { MuscleButton, MuscleSheet } from '../components/MuscleSheet';
import { TemplateEditor } from '../components/TemplateEditor';
import { SetLoggerRow, useTwoStepConfirm } from '../components/SetLoggerRow';
import { initialSetValues, cardioProfile, cardioSettings, cardioTotals, formatCardioDetails, formatCardioSummary as cardioSummary, formatCardioTotals, isCardioExercise, type CardioProfile } from '../utils/cardio';
import { beatsPrevious, bestSet, copyLastSessionPlan, formatBestSet, prefillFromLastSession, sameValues } from '../utils/sessionAids';
import { isCompound } from '../utils/muscleRoles';
import { startRestTimer, stopRestTimer } from '../components/RestTimer';
import { useMuscleFatigue } from '../components/MuscleMapSVG';
import { copilotReadonlyAdapter } from '../copilot/readonly-adapter';
import { buildTemplateWarnings, type CopilotSuggestion } from '../copilot/analyzer';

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

/** « 3 × 8–12 réps · repos 1:30 », « 6 × 100 m · repos 2:00 », « 3 × 0:45 · repos 0:30 ». */
function formatTarget(item: TemplateItem): string {
  let target: string;
  if (item.distanceMeters) target = formatDistance(item.distanceMeters);
  else if (item.durationSec) target = formatDuration(item.durationSec);
  else if (item.repsMin && item.repsMax && item.repsMin !== item.repsMax) target = `${item.repsMin}–${item.repsMax} réps`;
  else target = `${item.repsMax ?? item.repsMin ?? '?'} réps`;
  if (item.circuit) return `Circuit · ${item.sets} × ${target} · enchaîner avec l'exercice suivant`;
  return `Objectif ${item.sets} × ${target} · repos ${formatDuration(item.restSec)}`;
}

// ───────────────────────────── Choix du modèle ─────────────────────────────

interface TemplateRowProps {
  template: WorkoutTemplate;
  warning: CopilotSuggestion | undefined;
  alternativeName: string | undefined;
  onStart: (templateId: string) => void;
  onEdit: (template: WorkoutTemplate) => void;
}

function TemplateRow({ template, warning, alternativeName, onStart, onEdit }: TemplateRowProps) {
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
              {template.items.some((i) => i.circuit) ? ' · circuit' : ''}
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
          <button type="button" className="icon-btn icon-btn--plain" onClick={() => onEdit(template)} aria-label={`Modifier le modèle ${template.name}`}>
            <Pencil size={18} />
          </button>
        )}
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

function StartScreen({ defaultRestSec }: { defaultRestSec: number }) {
  const templates = useLiveQuery(getTemplates, []);
  const exercises = useLiveQuery(getExercises, []);
  const [editor, setEditor] = useState<{ template?: WorkoutTemplate } | null>(null);
  const warnings = useLiveQuery(() => buildTemplateWarnings(copilotReadonlyAdapter), []);
  const [environment, setEnvironment] = useState<TemplateEnvironment | null>(null);
  const visible = (templates ?? []).filter((t) => environment === null || t.environment === environment);

  return (
    <section className="view">
      <header className="view-header">
        <h1 className="title">Séance</h1>
      </header>

      <div className="start-actions">
        <button type="button" className="btn btn-primary btn-block" onClick={() => void startWorkout()}>
          <Play size={20} aria-hidden="true" />
          Séance libre
        </button>
        <button type="button" className="btn btn-glass btn-block" onClick={() => setEditor({})} disabled={!exercises}>
          <LayoutTemplate size={20} aria-hidden="true" />
          Créer un modèle
        </button>
      </div>

      <div className="section">
        <h2 className="section-title">Mes modèles</h2>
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
              onEdit={(template) => setEditor({ template })}
            />
          ))}
          {templates && visible.length === 0 && <li className="list-empty muted">Aucun modèle pour cet environnement.</li>}
        </ul>
        <p className="section-note">
          Les séries prévues sont pré-remplies avec votre dernière performance. Vous pouvez aussi enregistrer une séance
          terminée comme modèle depuis le Carnet.
        </p>
      </div>

      {editor && exercises && (
        <TemplateEditor initial={editor.template} exercises={exercises} defaultRestSec={defaultRestSec} onClose={() => setEditor(null)} />
      )}
    </section>
  );
}

// ───────────────────────────── Note & repos par exercice (V8) ─────────────────────────────

const REST_CHOICES = [45, 60, 90, 120, 180, 240] as const;
const SESSION_RPE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

function ExerciseExtras({
  exerciseId,
  pref,
  restSec,
  circuit,
  onStartRest,
}: {
  exerciseId: string;
  pref: ExercisePref | undefined;
  restSec: number;
  circuit: boolean;
  /** Repos manuel, présent quand le déclenchement automatique est coupé. */
  onStartRest?: () => void;
}) {
  const [note, setNote] = useState(pref?.note ?? '');
  const [restOpen, setRestOpen] = useState(false);
  useEffect(() => setNote(pref?.note ?? ''), [pref?.note]);
  const save = () => {
    if (note.trim() !== (pref?.note ?? '')) void saveExercisePref(exerciseId, { note });
  };
  return (
    <div className="exercise-extras">
      <div className="exercise-extras-row">
        <input
          className="exercise-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          placeholder="Note technique (réglage, prise…)"
          maxLength={80}
          aria-label="Note technique de l'exercice, gardée pour les prochaines séances"
          enterKeyHint="done"
        />
        {!circuit && onStartRest && (
          <button type="button" className="icon-btn icon-btn--plain rest-play" onClick={onStartRest} aria-label={`Lancer le repos (${formatDuration(restSec)})`}>
            <Play size={18} />
          </button>
        )}
        {!circuit && (
          <button
            type="button"
            className={`rest-chip num${pref?.restSec ? ' rest-chip--custom' : ''}`}
            aria-expanded={restOpen}
            onClick={() => setRestOpen((v) => !v)}
            aria-label={`Repos ${formatDuration(restSec)}${pref?.restSec ? ', propre à cet exercice' : ''} : modifier`}
          >
            Repos {formatDuration(restSec)}
          </button>
        )}
      </div>
      {restOpen && (
        <div className="segmented segmented--compact rest-choices" role="group" aria-label="Repos de cet exercice">
          <button
            type="button"
            className="segment"
            aria-pressed={!pref?.restSec}
            onClick={() => {
              void saveExercisePref(exerciseId, { restSec: null });
              setRestOpen(false);
            }}
          >
            Auto
          </button>
          {REST_CHOICES.map((sec) => (
            <button
              key={sec}
              type="button"
              className="segment num"
              aria-pressed={pref?.restSec === sec}
              onClick={() => {
                void saveExercisePref(exerciseId, { restSec: sec });
                setRestOpen(false);
              }}
            >
              {sec < 60 ? `${sec}s` : formatDuration(sec)}
            </button>
          ))}
        </div>
      )}
    </div>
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

  // V12.2 : le sélecteur s'ouvre sur tous les exercices, ou directement sur le cardio.
  const [pickerOpen, setPickerOpen] = useState<false | 'all' | 'cardio'>(false);
  const [finishing, setFinishing] = useState(false);
  const [sessionRpe, setSessionRpe] = useState<number | null>(null);
  const prefs = useLiveQuery(getExercisePrefs, []);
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
  const groups = useMemo(() => groupSetsByExercise(sets), [sets]);
  // V12.2 : profil de chaque machine de cardio (réglages utiles).
  const cardioOf = useMemo(() => {
    const map = new Map<string, CardioProfile>();
    for (const e of exercises ?? []) if (isCardioExercise(e)) map.set(e.id, cardioProfile(e));
    return map;
  }, [exercises]);
  const [focused, setFocused] = useState<string | null>(null);
  // Hooks AVANT tout retour anticipé (règle des hooks) : feuille des muscles (V8.4).
  const [muscleSheet, setMuscleSheet] = useState<{ exerciseId: string; name: string } | null>(null);
  // V13 : enregistrer la séance en cours comme modèle.
  const [saveOpen, setSaveOpen] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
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

  if (workout === undefined) return <section className="view" />;
  if (workout === null) return <StartScreen defaultRestSec={settings.restSeconds} />;

  const workoutId = workout.id;
  const isMachine = (exerciseId: string): boolean => {
    const p = cardioOf.get(exerciseId);
    // V13.0.1 : machines (tapis, escalier, vélo, rameur…) ; le cardio libre (corde, sprint) garde son repos.
    return Boolean(p && p.kind !== 'free');
  };
  const strengthGroups = groups.filter((g) => !cardioOf.has(g.exerciseId));
  // V13 : supersets de la séance (sinon ceux du modèle), dans l'ordre des exercices à l'écran.
  const links = new Set(workout.supersets ?? template?.items.filter((i) => i.circuit).map((i) => i.exerciseId) ?? []);
  const sessionItems = strengthGroups.map((g, i) => ({ exerciseId: g.exerciseId, circuit: links.has(g.exerciseId) && i < strengthGroups.length - 1 }));
  const linkedToPrevious = (i: number) => i > 0 && sessionItems[i - 1]!.circuit;
  const toggleLink = (exerciseId: string) => {
    const next = new Set(links);
    if (next.has(exerciseId)) next.delete(exerciseId);
    else next.add(exerciseId);
    void setWorkoutSupersets(workoutId, [...next]);
  };
  const cardioGroups = groups.filter((g) => cardioOf.has(g.exerciseId));
  const cardioDone = cardioTotals(cardioGroups.flatMap((g) => g.sets));
  const itemFor = (exerciseId: string): TemplateItem | undefined =>
    template?.items.find((item) => item.exerciseId === exerciseId);
  // Repos : réglage de l'exercice > modèle > réglage global (V8) ; V13 : réglage global selon
  // le type d'exercice (polyarticulaire ou isolation).
  const restFor = (exerciseId: string): number => {
    const exercise = exerciseById.get(exerciseId);
    const global = exercise && isCompound(exercise) ? settings.restCompoundSec : settings.restSeconds;
    return effectiveRestSec(prefs?.get(exerciseId)?.restSec, itemFor(exerciseId)?.restSec, global);
  };

  async function handlePick(exercise: Exercise) {
    setPickerOpen(false);
    if (groups.some((g) => g.exerciseId === exercise.id)) return; // déjà dans la séance
    // V12.1 : première série pré-remplie avec la meilleure série de la dernière séance (celle
    // qu'affiche « Dernière : … » dans le sélecteur), échauffement exclu ; à ajuster puis valider.
    const prev = await getLastPerformance(exercise.id, workoutId);
    await addSet(workoutId, exercise.id, prefillFromLastSession(prev, exercise.trackingMode) ?? initialSetValues(exercise));
  }

  async function handleAddSet(exercise: Exercise | undefined, exerciseId: string, groupSets: WorkoutSet[]) {
    const source = groupSets[groupSets.length - 1] ?? previous?.get(exerciseId)?.[groupSets.length];
    await addSet(
      workoutId,
      exerciseId,
      // Cardio : réglages de la machine repris, mesures (calories, fréquence cardiaque) à saisir.
      source ? { ...source, cardio: cardioSettings(source.cardio) } : exercise ? initialSetValues(exercise) : defaultSetValues('weighted'),
    );
  }

  async function handleToggle(set: WorkoutSet, patch: SetPatch = {}) {
    const completed = !set.completed;
    await updateSet(set.id, { ...patch, completed });
    if (!completed) return;
    // V10.1 : repos lancé dès la coche (classique, si activé) ; circuit : exercice suivant du tour,
    // repos complet seulement à la fin du tour.
    // V12.2 : pas de repos automatique après une machine de cardio (tapis, vélo, rameur…).
    const next = decideAfterSet({ exerciseId: set.exerciseId, items: sessionItems, restSec: restFor(set.exerciseId), autoRest: settings.autoRest && !isMachine(set.exerciseId) });
    if (next.restSec !== null) startRestTimer(next.restSec);
    if (next.focusExerciseId) focusExercise(next.focusExerciseId);
    // Retour haptique : bref à la validation, double si la série bat un record.
    const marks = markRecordSets(await getCompletedSetsForExercise(set.exerciseId), modeOf(set.exerciseId), bodyweightKg);
    haptic(settings.vibration, marks.has(set.id) ? [12, 60, 12] : 10);
  }

  /** Amène à l'écran l'exercice suivant du circuit (s'il reste des séries) et le met en évidence. */
  function focusExercise(exerciseId: string) {
    const target = document.getElementById(`exercise-${exerciseId}`);
    if (!target) return;
    target.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    setFocused(exerciseId);
    window.setTimeout(() => setFocused((current) => (current === exerciseId ? null : current)), 1600);
  }

  /** « Copier la dernière séance » (V13) : valeurs et nombre de séries de la séance précédente. */
  async function copyLast(exerciseId: string, groupSets: WorkoutSet[], prev: WorkoutSet[]) {
    const { updates, extra } = copyLastSessionPlan(groupSets, prev);
    for (const u of updates) await updateSet(u.id, u.patch);
    for (const values of extra) {
      const created = await addSet(workoutId, exerciseId, { ...values, cardio: undefined });
      if (values.isWarmup) await updateSet(created.id, { isWarmup: true });
    }
  }

  async function saveAsTemplate() {
    try {
      const t = await saveWorkoutAsTemplate(workoutId, templateName);
      setSaved(`Modèle « ${t.name} » enregistré dans Mes modèles.`);
      setSaveOpen(false);
      setTemplateName('');
    } catch (err) {
      setSaved(err instanceof Error ? err.message : 'Modèle non enregistré.');
    }
  }

  async function handleFinish() {
    stopRestTimer();
    await finishWorkout(workoutId, sessionRpe);
    setFinishing(false);
    setSessionRpe(null);
  }

  const elapsedSec = Math.floor((now - workout.startedAt) / 1000);

  return (
    <section className="view">
      <header className="session-head">
        <div className="session-bar">
          <span className="eyebrow">{template ? template.name : 'Séance libre'}</span>
          <button type="button" className={`btn ${finishing ? 'btn-warn' : 'btn-tinted'}`} aria-expanded={finishing} onClick={() => setFinishing((v) => !v)}>
            <Flag size={18} />
            {finishing ? 'Annuler' : 'Terminer'}
          </button>
        </div>
        {finishing && (
          <div className="panel panel-pad finish-panel">
            <p className="copilot-title">Effort de la séance</p>
            <p className="section-note">1 = très facile · 10 = effort max. Facultatif, croisé avec la fatigue 72 h.</p>
            <div className="rpe-scale" role="group" aria-label="Effort de la séance, de 1 (très facile) à 10 (effort max)">
              {SESSION_RPE.map((v) => (
                <button key={v} type="button" className="segment num" aria-pressed={sessionRpe === v} onClick={() => setSessionRpe(sessionRpe === v ? null : v)}>
                  {v}
                </button>
              ))}
            </div>
            <button type="button" className="btn btn-primary btn-block" onClick={() => void handleFinish()}>
              <Flag size={18} aria-hidden="true" />
              {sessionRpe ? `Terminer · effort ${sessionRpe}/10` : 'Terminer sans noter'}
            </button>
          </div>
        )}
        {/* V10.1 : indicateurs utiles en séance (plus de tonnage cumulé). */}
        <div className="stats">
          <div>
            <div className="stat-value num">
              {completedSetCount(sets)}
              <span className="muted"> / {sets.length} séries</span>
            </div>
            <div className="stat-label">Séries validées</div>
          </div>
          <div>
            <div className="stat-value num">{formatDuration(elapsedSec)}</div>
            <div className="stat-label">Durée</div>
          </div>
          {cardioGroups.length > 0 && (
            <div>
              <div className="stat-value num">
                {Math.round(cardioDone.durationSec / 60)}
                <span className="muted"> min</span>
              </div>
              <div className="stat-label">Cardio</div>
            </div>
          )}
        </div>
        <span
          className="session-progress"
          role="progressbar"
          aria-label="Progression de la séance"
          aria-valuemin={0}
          aria-valuemax={sets.length}
          aria-valuenow={completedSetCount(sets)}
        >
          <span style={{ transform: `scaleX(${sets.length ? completedSetCount(sets) / sets.length : 0})` }} />
        </span>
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
        {/* V13 : la séance en cours devient un modèle (ordre, supersets, séries cibles). */}
        {saveOpen ? (
          <div className="panel panel-pad save-template">
            <input
              className="text-input"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              placeholder="Nom du modèle (ex. Dos / Épaules / Biceps)"
              maxLength={80}
              aria-label="Nom du modèle"
              enterKeyHint="done"
            />
            <div className="button-row">
              <button type="button" className="btn btn-ghost" onClick={() => setSaveOpen(false)}>
                Annuler
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void saveAsTemplate()} disabled={groups.length === 0}>
                Enregistrer
              </button>
            </div>
          </div>
        ) : (
          groups.length > 0 && (
            <button type="button" className="btn btn-ghost btn-block" onClick={() => { setSaved(null); setSaveOpen(true); }}>
              <BookmarkPlus size={18} aria-hidden="true" />
              Enregistrer en modèle
            </button>
          )
        )}
        {saved && <p className="section-note" role="status">{saved}</p>}
      </header>

      {[...strengthGroups, ...cardioGroups].map((group, gi) => {
        const exercise = exerciseById.get(group.exerciseId);
        const cardio = cardioOf.get(group.exerciseId);
        // V12.2 : partie Cardio après la musculation, avec le total validé.
        const cardioHeading =
          gi === strengthGroups.length && cardio ? (
            <header className="cardio-head">
              <h2 className="section-title">Cardio</h2>
              <span className="cardio-head-total num">{cardioDone.count > 0 ? formatCardioTotals(cardioDone) : 'À valider en fin d\'effort'}</span>
            </header>
          ) : null;
        const mode = modeOf(group.exerciseId);
        const prev = previous?.get(group.exerciseId) ?? [];
        const prevBest = bestSet(prev, mode);
        const item = itemFor(group.exerciseId);
        const nextId = group.sets.find((s) => !s.completed)?.id;
        // V13 : supersets (bandeau latéral) et copie de la dernière séance.
        const si = strengthGroups.findIndex((g) => g.exerciseId === group.exerciseId);
        const inSuperset = si >= 0 && (sessionItems[si]!.circuit || linkedToPrevious(si));
        const canCopy = prev.length > 0 && group.sets.some((s, i) => !s.completed && prev[i] && !sameValues(s, prev[i]!)) || prev.length > group.sets.length;
        return (
          <div key={group.exerciseId} className="exercise-block">
          {cardioHeading}
          <article id={`exercise-${group.exerciseId}`} className={`panel${focused === group.exerciseId ? ' exercise-card--focus' : ''}${inSuperset ? ' exercise-card--superset' : ''}`}>
            {si >= 0 && linkedToPrevious(si) && <span className="superset-tag">Superset</span>}
            <header className="exercise-head">
              <h2 className="exercise-name">{exercise?.name ?? 'Exercice inconnu'}</h2>
              <span className="exercise-head-end">
                {exercise && <MuscleButton exerciseName={exercise.name} onOpen={() => setMuscleSheet({ exerciseId: exercise.id, name: exercise.name })} />}
              </span>
            </header>
            {/* V11.3 : repère « Dernière performance » (meilleure série de la séance précédente, hors échauffement). */}
            <p className="exercise-prev num">
              {prevBest
                ? `Dernière fois : ${cardio ? [cardioSummary(prevBest), formatCardioDetails(prevBest, cardio)].filter(Boolean).join(' · ') : formatBestSet(prevBest, mode)}`
                : 'Première fois sur cet exercice'}
            </p>
            {item && <p className="exercise-target num">{formatTarget(item)}</p>}
            {canCopy && !cardio && (
              <button type="button" className="btn btn-ghost btn-compact copy-last" onClick={() => void copyLast(group.exerciseId, group.sets, prev)}>
                <Copy size={16} aria-hidden="true" />
                Copier la dernière séance
              </button>
            )}
            <ExerciseExtras
              exerciseId={group.exerciseId}
              pref={prefs?.get(group.exerciseId)}
              restSec={restFor(group.exerciseId)}
              circuit={Boolean(item?.circuit) || isMachine(group.exerciseId)}
              onStartRest={settings.autoRest ? undefined : () => startRestTimer(restFor(group.exerciseId))}
            />
            {group.sets.map((set, i) => (
              <SetLoggerRow
                key={set.id}
                set={set}
                index={i}
                mode={mode}
                tracksDistance={exercise?.tracksDistance ?? false}
                previous={prev[i]}
                previousInSession={i > 0 ? group.sets[i - 1] : undefined}
                isNext={set.id === nextId}
                bodyweightKg={bodyweightKg}
                records={recordSets.get(set.id)}
                beat={beatsPrevious(set, prev[i], mode)}
                cardio={cardio}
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
                {cardio ? 'Bloc de cardio' : 'Série'}
              </button>
            </div>
          </article>
          {si >= 0 && si < strengthGroups.length - 1 && (
            <button
              type="button"
              className={`superset-link${links.has(group.exerciseId) ? ' superset-link--on' : ''}`}
              aria-pressed={links.has(group.exerciseId)}
              onClick={() => toggleLink(group.exerciseId)}
            >
              {links.has(group.exerciseId) ? <Unlink size={16} aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />}
              {links.has(group.exerciseId) ? 'Délier le superset' : 'Lier en superset'}
            </button>
          )}
          </div>
        );
      })}

      <button type="button" className="btn btn-primary btn-block" onClick={() => setPickerOpen('all')} disabled={!exercises}>
        <Plus size={20} />
        Ajouter un exercice
      </button>
      <button type="button" className="btn btn-glass btn-block" onClick={() => setPickerOpen('cardio')} disabled={!exercises}>
        <Activity size={20} aria-hidden="true" />
        Ajouter du cardio
      </button>

      {muscleSheet && (
        <MuscleSheet workoutId={workoutId} exerciseId={muscleSheet.exerciseId} exerciseName={muscleSheet.name} onClose={() => setMuscleSheet(null)} />
      )}
      {pickerOpen && exercises && (
        <ExercisePicker
          exercises={exercises}
          fatigue={fatigue}
          initialGroup={pickerOpen === 'cardio' ? 'cardio' : null}
          onPick={(e) => void handlePick(e)}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </section>
  );
}
