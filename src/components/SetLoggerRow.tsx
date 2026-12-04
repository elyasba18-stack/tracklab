import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Disc3, Minus, Pause, Play, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { SetPatch, TrackingMode, WorkoutSet } from '../types/workout';
import { formatChrono, formatKg, formatSetSummary } from '../utils/metrics';
import { cardioDistance, formatCardioDetails, formatCardioSummary as cardioSummary, formatKm, type CardioProfile } from '../utils/cardio';
import { NumberField } from './SetDraftEditor';
import { RECORD_LABELS, type RecordKind } from '../utils/progression';
import { stopRestTimer } from './RestTimer';
import { copyValues, sameValues } from '../utils/sessionAids';
import { PlateCalculator } from './PlateCalculator';

/**
 * Confirmation en deux touches sur le même bouton (pas de modale).
 * Le bouton se réarme seul après `timeoutMs`.
 */
export function useTwoStepConfirm(timeoutMs = 3000) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), timeoutMs);
    return () => window.clearTimeout(t);
  }, [armed, timeoutMs]);
  const trigger = useCallback(
    (action: () => void) => {
      if (armed) {
        setArmed(false);
        action();
      } else {
        setArmed(true);
      }
    },
    [armed],
  );
  const reset = useCallback(() => setArmed(false), []);
  return { armed, trigger, reset };
}

export interface StepperProps {
  label: string;
  unit: string;
  value: number;
  step: number;
  decimals: number;
  max: number;
  onChange: (value: number) => void;
}

export function Stepper({ label, unit, value, step, decimals, max, onChange }: StepperProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (v: number) => Math.min(max, Math.max(0, Number(v.toFixed(decimals))));
  const formatted = decimals > 0 ? formatKg(value) : String(value);

  const commit = () => {
    if (draft === null) return;
    const parsed = Number.parseFloat(draft.replace(',', '.'));
    if (Number.isFinite(parsed)) onChange(clamp(parsed));
    setDraft(null);
  };

  return (
    <div className="stepper">
      <button type="button" className="icon-btn stepper-btn" onClick={() => onChange(clamp(value - step))} aria-label={`${label} moins ${step}`}>
        <Minus size={24} />
      </button>
      <label className="stepper-field">
        <input
          className="stepper-input num"
          inputMode={decimals > 0 ? 'decimal' : 'numeric'}
          enterKeyHint="done"
          aria-label={label}
          value={draft ?? formatted}
          onFocus={(e) => {
            setDraft(formatted);
            e.currentTarget.select();
          }}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
        <span className="stepper-unit">{unit}</span>
      </label>
      <button type="button" className="icon-btn stepper-btn" onClick={() => onChange(clamp(value + step))} aria-label={`${label} plus ${step}`}>
        <Plus size={24} />
      </button>
    </div>
  );
}

// ───────────────────────────── Chronomètre d'effort ─────────────────────────────

/**
 * Chronomètre persistant (une seule série chronométrée à la fois) : l'instant de
 * départ est stocké, il survit donc au changement d'onglet et à la mise en veille.
 */
const STOPWATCH_KEY = 'tracklab.stopwatch';
const STOPWATCH_EVENT = 'tracklab:stopwatch-change';

interface StopwatchState {
  setId: string;
  startedAt: number;
}

function readStopwatch(): StopwatchState | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STOPWATCH_KEY) ?? 'null');
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'setId' in parsed &&
      'startedAt' in parsed &&
      typeof parsed.setId === 'string' &&
      typeof parsed.startedAt === 'number'
    ) {
      return { setId: parsed.setId, startedAt: parsed.startedAt };
    }
  } catch {
    /* état illisible */
  }
  return null;
}

function writeStopwatch(state: StopwatchState | null): void {
  if (state) localStorage.setItem(STOPWATCH_KEY, JSON.stringify(state));
  else localStorage.removeItem(STOPWATCH_KEY);
  window.dispatchEvent(new Event(STOPWATCH_EVENT));
}

function useStopwatch(setId: string) {
  const [state, setState] = useState(readStopwatch);
  const [now, setNow] = useState(() => Date.now());
  const running = state?.setId === setId;

  useEffect(() => {
    const sync = () => setState(readStopwatch());
    window.addEventListener(STOPWATCH_EVENT, sync);
    return () => window.removeEventListener(STOPWATCH_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [running]);

  const elapsedSec = running && state ? Math.max(0, (now - state.startedAt) / 1000) : 0;
  return {
    running,
    elapsedSec,
    start: () => {
      stopRestTimer(); // l'effort commence : le repos est terminé
      setNow(Date.now());
      writeStopwatch({ setId, startedAt: Date.now() });
    },
    /** Arrête et renvoie la durée mesurée, au dixième de seconde. */
    stop: (): number => {
      const current = readStopwatch();
      writeStopwatch(null);
      return current?.setId === setId ? Math.round(((Date.now() - current.startedAt) / 1000) * 10) / 10 : 0;
    },
    cancel: () => {
      if (readStopwatch()?.setId === setId) writeStopwatch(null);
    },
  };
}

// ───────────────────────────── Ligne de série ─────────────────────────────

const ADDED_WEIGHT_PRESETS = [0, 5, 10, 15] as const;
/** Effort perçu : 6 (facile) à 10 (échec). Optionnel ; sert au copilote (surcharge progressive). */
const RPE_VALUES = [6, 7, 8, 9, 10] as const;

interface SetLoggerRowProps {
  set: WorkoutSet;
  index: number;
  mode: TrackingMode;
  /** Exercice chronométré avec distance (sprint…). */
  tracksDistance: boolean;
  previous: WorkoutSet | undefined;
  /** Série juste au-dessus dans la séance (V11.3) : source du bouton « dupliquer ». */
  previousInSession?: WorkoutSet | undefined;
  /** Prochaine série à faire : ouverte d'office. */
  isNext: boolean;
  /** Poids de corps courant (affichage PDC). */
  bodyweightKg: number;
  onChange: (patch: SetPatch) => void;
  /** Valide / dévalide la série ; `patch` est enregistré dans la même écriture. */
  onToggleComplete: (patch?: SetPatch) => void;
  onDelete: () => void;
  /** Records battus par cette série (badge PR). */
  records?: readonly RecordKind[] | undefined;
  /** Machine de cardio (V12.2) : durée en minutes, distance en km, réglages et mesures. */
  cardio?: CardioProfile | undefined;
  /** Série validée qui bat la même série de la séance précédente (V13, badge « + »). */
  beat?: boolean;
}


/** Saisie rapide d'une série, pensée pour le pouce : gros boutons, validation pleine largeur. */
export function SetLoggerRow({
  set,
  index,
  mode,
  tracksDistance,
  previous,
  previousInSession,
  isNext,
  bodyweightKg,
  onChange,
  onToggleComplete,
  onDelete,
  records,
  cardio,
  beat = false,
}: SetLoggerRowProps) {
  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const [platesOpen, setPlatesOpen] = useState(false);
  const deleteConfirm = useTwoStepConfirm();
  const stopwatch = useStopwatch(set.id);

  // Validation / dévalidation : on revient à l'ouverture automatique.
  useEffect(() => setManualOpen(null), [set.completed]);

  const expanded = manualOpen ?? (!set.completed && isNext);
  const summary = cardio ? cardioSummary(set) : formatSetSummary(set, mode);
  const details = cardio ? formatCardioDetails(set, cardio) : '';
  const setCardio = (patch: Partial<NonNullable<WorkoutSet['cardio']>>) => onChange({ cardio: { ...set.cardio, ...patch } });
  const estimated = cardio ? cardioDistance(set) : null;
  // Échauffement (V11.3, libellé « Échauff. » en V11.4) : repos lancé, mais hors records et fatigue.
  const toggleWarmup = () => onChange({ isWarmup: !set.isWarmup });
  const warmupLabel = set.isWarmup ? `Série ${index + 1} : échauffement (toucher pour en faire une série de travail)` : `Marquer la série ${index + 1} comme échauffement`;
  const warmupBadge = (
    <button
      type="button"
      className={`set-index set-index-btn num${set.isWarmup ? ' set-index--warmup' : ''}`}
      aria-pressed={Boolean(set.isWarmup)}
      onClick={toggleWarmup}
      aria-label={warmupLabel}
    >
      {set.isWarmup ? 'Échauff.' : index + 1}
    </button>
  );
  const copySource = previousInSession ?? previous;

  if (!expanded) {
    return (
      <div className={`set-row${set.completed ? '' : ' set-row--pending'}${set.isWarmup ? ' set-row--warmup' : ''}`}>
        {warmupBadge}
        <button type="button" className="set-summary num" onClick={() => setManualOpen(true)} aria-label={`Modifier la série ${index + 1}`}>
          {summary}
          {set.rpe !== null && <span className="set-rpe"> · Effort {set.rpe}</span>}
          {details && <span className="set-cardio-details">{details}</span>}
        </button>
        {beat && set.completed && (
          <span className="beat-badge" aria-label="Mieux que la séance précédente" title="Mieux que la séance précédente">
            +
          </span>
        )}
        {records && records.length > 0 && (
          <span className="pr-badge" title={records.map((k) => RECORD_LABELS[k]).join(', ')} aria-label={`Record : ${records.map((k) => RECORD_LABELS[k]).join(', ')}`}>
            Record
          </span>
        )}
        <button
          type="button"
          className="check-btn"
          aria-pressed={set.completed}
          onClick={() => onToggleComplete()}
          aria-label={set.completed ? 'Annuler la validation' : `Valider la série ${index + 1}`}
        >
          <Check size={24} strokeWidth={3} />
        </button>
      </div>
    );
  }

  const presetsWithCurrent: number[] = ADDED_WEIGHT_PRESETS.includes(set.addedWeightKg as (typeof ADDED_WEIGHT_PRESETS)[number])
    ? [...ADDED_WEIGHT_PRESETS]
    : [...ADDED_WEIGHT_PRESETS, set.addedWeightKg].sort((a, b) => a - b);

  const displaySec = stopwatch.running ? stopwatch.elapsedSec : set.durationSec;

  return (
    <div className={`set-row set-row--open${set.isWarmup ? ' set-row--warmup' : ''}`}>
      <div className="set-row-head">
        <span className={`set-index num${set.isWarmup ? ' set-index--warmup-text' : ''}`}>{index + 1}</span>
        <span className="set-prev num">Séance passée : {previous ? (cardio ? [cardioSummary(previous), formatCardioDetails(previous, cardio)].filter(Boolean).join(' · ') : formatSetSummary(previous, mode)) : '—'}</span>
        <button type="button" className={`warmup-toggle${set.isWarmup ? ' warmup-toggle--on' : ''}`} aria-pressed={Boolean(set.isWarmup)} onClick={toggleWarmup} aria-label={warmupLabel}>
          Échauff.
        </button>
        <button
          type="button"
          className={`icon-btn ${deleteConfirm.armed ? 'icon-btn--danger' : 'icon-btn--plain'}`}
          onClick={() =>
            deleteConfirm.trigger(() => {
              stopwatch.cancel();
              onDelete();
            })
          }
          aria-label={deleteConfirm.armed ? 'Confirmer la suppression' : 'Supprimer la série'}
        >
          <Trash2 size={20} />
        </button>
      </div>

      {copySource && !sameValues(copySource, set) && (
        <button type="button" className="btn btn-ghost btn-compact set-copy" onClick={() => onChange(copyValues(copySource))}>
          <Copy size={16} aria-hidden="true" />
          {previousInSession ? 'Dupliquer la série précédente' : 'Reprendre la séance précédente'} · {cardio ? cardioSummary(copySource) : formatSetSummary(copySource, mode)}
        </button>
      )}

      {mode === 'weighted' && (
        <>
          <Stepper label="Poids" unit="kg" value={set.weightKg} step={2.5} decimals={2} max={1000} onChange={(weightKg) => onChange({ weightKg })} />
          <button
            type="button"
            className={`btn btn-ghost btn-compact plate-toggle${platesOpen ? ' plate-toggle--open' : ''}`}
            aria-expanded={platesOpen}
            onClick={() => setPlatesOpen((v) => !v)}
          >
            <Disc3 size={18} aria-hidden="true" /> Disques à charger
          </button>
          {platesOpen && <PlateCalculator totalKg={set.weightKg} />}
          <Stepper label="Répétitions" unit="réps" value={set.reps} step={1} decimals={0} max={999} onChange={(reps) => onChange({ reps })} />
        </>
      )}

      {mode === 'bodyweight' && (
        <>
          <div className="bodyweight-row">
            <span className="pdc-chip num" title="Poids du corps relevé">
              Poids du corps <span className="muted">{formatKg(set.bodyweightKg ?? bodyweightKg)} kg</span>
            </span>
            <div className="segmented segmented--compact" role="group" aria-label="Lest">
              {presetsWithCurrent.map((kg) => (
                <button
                  key={kg}
                  type="button"
                  className="segment num"
                  aria-pressed={set.addedWeightKg === kg}
                  onClick={() => onChange({ addedWeightKg: kg })}
                >
                  +{formatKg(kg)}
                </button>
              ))}
            </div>
          </div>
          {/* V11.3 : lest libre (+ kg) sur tout exercice au poids du corps, en plus des raccourcis. */}
          <Stepper label="Lest" unit="kg de lest" value={set.addedWeightKg} step={1.25} decimals={2} max={300} onChange={(addedWeightKg) => onChange({ addedWeightKg })} />
          <Stepper label="Répétitions" unit="réps" value={set.reps} step={1} decimals={0} max={999} onChange={(reps) => onChange({ reps })} />
        </>
      )}

      {(mode !== 'timed' || cardio) && (
        <div className="rpe-row">
          <span className="rpe-label">Effort</span>
          <div className="segmented segmented--compact" role="group" aria-label="Effort ressenti, de 1 (très facile) à 10 (effort max), facultatif">
            {RPE_VALUES.map((value) => (
              <button
                key={value}
                type="button"
                className="segment num"
                aria-pressed={set.rpe === value}
                onClick={() => onChange({ rpe: set.rpe === value ? null : value })}
              >
                {value}
              </button>
            ))}
          </div>
          <p className="rpe-legend">1 = très facile · 10 = effort max</p>
        </div>
      )}

      {mode === 'timed' && (
        <>
          <div className={`stopwatch${stopwatch.running ? ' stopwatch--running' : ''}`}>
            <button
              type="button"
              className="icon-btn stepper-btn"
              onClick={() => {
                stopwatch.cancel();
                onChange({ durationSec: 0 });
              }}
              aria-label="Remettre le chrono à zéro"
            >
              <RotateCcw size={22} />
            </button>
            <span className="stopwatch-time num" aria-live="off">
              {formatChrono(displaySec)}
            </span>
            <button
              type="button"
              className={`stopwatch-toggle ${stopwatch.running ? 'stopwatch-toggle--stop' : ''}`}
              onClick={() => {
                if (stopwatch.running) {
                  // Arrêt : durée enregistrée + série validée (déclenche le minuteur de repos).
                  onToggleComplete({ durationSec: stopwatch.stop() });
                } else {
                  stopwatch.start();
                }
              }}
              aria-label={stopwatch.running ? 'Arrêter le chrono et valider' : 'Démarrer le chrono'}
            >
              {stopwatch.running ? <Pause size={26} /> : <Play size={26} />}
            </button>
          </div>
          {!stopwatch.running && !cardio && (
            <Stepper
              label="Durée"
              unit="secondes"
              value={set.durationSec}
              step={5}
              decimals={1}
              max={36000}
              onChange={(durationSec) => onChange({ durationSec })}
            />
          )}
          {/* V12.2 : cardio en salle, durée en minutes et distance en km, réglages de la machine. */}
          {!stopwatch.running && cardio && (
            <Stepper
              label="Durée"
              unit="min"
              value={Math.round((set.durationSec / 60) * 10) / 10}
              step={1}
              decimals={1}
              max={600}
              onChange={(min) => onChange({ durationSec: Math.round(min * 60) })}
            />
          )}
          {/* V13.0.1 : champs selon la machine (tapis, escalier, machine à distance, cardio libre). */}
          {cardio?.speed && (
            <Stepper label="Vitesse" unit="km/h" value={set.cardio?.speedKmh ?? 0} step={0.1} decimals={1} max={40} onChange={(speedKmh) => setCardio({ speedKmh })} />
          )}
          {cardio?.incline && (
            <Stepper label="Inclinaison" unit="% d'inclinaison" value={set.cardio?.inclinePct ?? 0} step={0.5} decimals={1} max={40} onChange={(inclinePct) => setCardio({ inclinePct })} />
          )}
          {cardio?.distance && (
            <Stepper
              label="Distance"
              unit={cardio.speed ? 'km (facultatif)' : 'km'}
              value={Math.round((set.distanceMeters ?? 0) / 10) / 100}
              step={0.1}
              decimals={2}
              max={300}
              onChange={(km) => onChange({ distanceMeters: km > 0 ? Math.round(km * 1000) : null })}
            />
          )}
          {cardio?.speed && !set.distanceMeters && estimated && (
            <p className="cardio-live num">Distance estimée : {formatKm(estimated.meters)} (vitesse × durée)</p>
          )}
          {cardio?.level && (
            <Stepper
              label={cardio.kind === 'stairs' ? 'Niveau / palier' : 'Résistance / niveau'}
              unit={cardio.kind === 'stairs' ? 'niveau / palier' : 'résistance / niveau'}
              value={set.cardio?.level ?? 0}
              step={1}
              decimals={0}
              max={50}
              onChange={(level) => setCardio({ level })}
            />
          )}
          {cardio && (
            <div className="cardio-measures">
              {cardio.floors && <NumberField label="étages / marches" value={set.cardio?.floors ?? null} allowEmpty onChange={(v) => setCardio({ floors: v ?? 0 })} />}
              {cardio.rounds && <NumberField label="tours / réps" value={set.cardio?.rounds ?? null} allowEmpty onChange={(v) => setCardio({ rounds: v ?? 0 })} />}
              <NumberField label="kcal" value={set.cardio?.calories ?? null} allowEmpty onChange={(v) => setCardio({ calories: v ?? 0 })} />
              <NumberField label="bpm moyen" value={set.cardio?.avgHeartRate ?? null} allowEmpty onChange={(v) => setCardio({ avgHeartRate: v ?? 0 })} />
            </div>
          )}
          {cardio && details && <p className="cardio-live num">{details}</p>}
          {!cardio && tracksDistance && (
            <Stepper
              label="Distance"
              unit="mètres"
              value={set.distanceMeters ?? 0}
              step={(set.distanceMeters ?? 0) >= 1000 ? 100 : 10}
              decimals={0}
              max={100000}
              onChange={(distanceMeters) => onChange({ distanceMeters: distanceMeters > 0 ? distanceMeters : null })}
            />
          )}
        </>
      )}

      {set.completed ? (
        <button type="button" className="btn btn-ghost btn-block" onClick={() => setManualOpen(false)}>
          Fermer
        </button>
      ) : (
        !stopwatch.running && (
          <button type="button" className="btn btn-success btn-block" onClick={() => onToggleComplete()}>
            <Check size={22} strokeWidth={3} />
            Valider la série
          </button>
        )
      )}
    </div>
  );
}
