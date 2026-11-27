import { useCallback, useEffect, useState } from 'react';
import { Check, Minus, Plus, Trash2 } from 'lucide-react';
import type { SetPatch, TrackingMode, WorkoutSet } from '../types/workout';
import { formatKg, formatSetSummary } from '../utils/metrics';
import { RECORD_LABELS, type RecordKind } from '../utils/progression';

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

interface SetLoggerRowProps {
  set: WorkoutSet;
  index: number;
  tracking: TrackingMode;
  previous: WorkoutSet | undefined;
  onChange: (patch: SetPatch) => void;
  onToggleComplete: () => void;
  onDelete: () => void;
  /** Records battus par cette série (badge PR). */
  records?: readonly RecordKind[] | undefined;
}

/** Saisie rapide d'une série, pensée pour le pouce : gros boutons ±, validation pleine largeur. */
export function SetLoggerRow({ set, index, tracking, previous, onChange, onToggleComplete, onDelete, records }: SetLoggerRowProps) {
  const [expanded, setExpanded] = useState(!set.completed);
  const deleteConfirm = useTwoStepConfirm();

  useEffect(() => setExpanded(!set.completed), [set.completed]);

  if (!expanded) {
    return (
      <div className="set-row">
        <span className="set-index num">{index + 1}</span>
        <button type="button" className="set-summary num" onClick={() => setExpanded(true)} aria-label={`Modifier la série ${index + 1}`}>
          {formatSetSummary(set, tracking)}
        </button>
        {records && records.length > 0 && (
          <span className="pr-badge" title={records.map((k) => RECORD_LABELS[k]).join(', ')} aria-label={`Record : ${records.map((k) => RECORD_LABELS[k]).join(', ')}`}>
            PR
          </span>
        )}
        <button type="button" className="check-btn" aria-pressed={set.completed} onClick={onToggleComplete} aria-label="Annuler la validation">
          <Check size={24} strokeWidth={3} />
        </button>
      </div>
    );
  }

  return (
    <div className="set-row set-row--open">
      <div className="set-row-head">
        <span className="set-index num">{index + 1}</span>
        <span className="set-prev num">
          Précédent : {previous ? formatSetSummary(previous, tracking) : '—'}
        </span>
        <button
          type="button"
          className={`icon-btn ${deleteConfirm.armed ? 'icon-btn--danger' : 'icon-btn--plain'}`}
          onClick={() => deleteConfirm.trigger(onDelete)}
          aria-label={deleteConfirm.armed ? 'Confirmer la suppression' : 'Supprimer la série'}
        >
          <Trash2 size={20} />
        </button>
      </div>

      {tracking !== 'duration' && (
        <Stepper
          label={tracking === 'reps' ? 'Lest' : 'Poids'}
          unit="kg"
          value={set.weightKg}
          step={2.5}
          decimals={2}
          max={1000}
          onChange={(weightKg) => onChange({ weightKg })}
        />
      )}
      {tracking !== 'duration' && (
        <Stepper label="Répétitions" unit="reps" value={set.reps} step={1} decimals={0} max={999} onChange={(reps) => onChange({ reps })} />
      )}
      {tracking === 'duration' && (
        <Stepper label="Durée" unit="secondes" value={set.durationSec} step={5} decimals={0} max={36000} onChange={(durationSec) => onChange({ durationSec })} />
      )}

      {set.completed ? (
        <button type="button" className="btn btn-ghost btn-block" onClick={() => setExpanded(false)}>
          Fermer
        </button>
      ) : (
        <button type="button" className="btn btn-success btn-block" onClick={onToggleComplete}>
          <Check size={22} strokeWidth={3} />
          Valider la série
        </button>
      )}
    </div>
  );
}
