import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { Exercise, SetDraft } from '../types/workout';
import { cardioProfile } from '../utils/cardio';

/**
 * Édition rapide de séries « brouillon » (V7) : aperçu du copilote, séance consignée
 * a posteriori dans le Carnet. Champs adaptés à la modalité de l'exercice, ≥ 48 px.
 */

type ExerciseInfo = Pick<Exercise, 'trackingMode' | 'tracksDistance'> & Partial<Pick<Exercise, 'category' | 'id' | 'name'>>;

export function NumberField({
  label,
  value,
  onChange,
  step = 1,
  allowEmpty = false,
}: {
  label: string;
  value: number | null;
  onChange: (v: number | null) => void;
  step?: number;
  allowEmpty?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = value === null ? '' : String(value).replace('.', ',');
  return (
    <label className="mini-field">
      <input
        className="num"
        inputMode={step < 1 ? 'decimal' : 'numeric'}
        value={draft ?? shown}
        placeholder={allowEmpty ? '—' : undefined}
        aria-label={label}
        onFocus={(e) => {
          setDraft(shown);
          e.currentTarget.select();
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const raw = (draft ?? '').trim();
          if (raw === '' && allowEmpty) onChange(null);
          else {
            const parsed = Number.parseFloat(raw.replace(',', '.'));
            if (Number.isFinite(parsed) && parsed >= 0) onChange(parsed);
          }
          setDraft(null);
        }}
      />
      <span>{label}</span>
    </label>
  );
}

export const emptyDraft = (): SetDraft => ({ weightKg: 0, addedWeightKg: 0, reps: 0, durationSec: 0, distanceMeters: null, rpe: null });

interface SetDraftListProps {
  exercise: ExerciseInfo | undefined;
  sets: SetDraft[];
  onChange: (sets: SetDraft[]) => void;
  /** Afficher le champ RPE (carnet) ; masqué dans l'aperçu compact du copilote. */
  showRpe?: boolean;
  /** Afficher « + Série » (duplique la dernière série). */
  allowAdd?: boolean;
}

export function SetDraftList({ exercise, sets, onChange, showRpe = false, allowAdd = false }: SetDraftListProps) {
  const mode = exercise?.trackingMode ?? 'weighted';
  // V12.2 : cardio saisi en minutes et en km (stocké en secondes et en mètres).
  const cardio = mode === 'timed' && exercise?.category === 'cardio';
  // V13.0.1 : mêmes champs qu'en séance, selon la machine.
  const profile = cardio && exercise ? cardioProfile({ id: exercise.id ?? '', name: exercise.name ?? '', tracksDistance: exercise.tracksDistance }) : null;
  const setCardio = (i: number, patch: Partial<NonNullable<SetDraft['cardio']>>) => update(i, { cardio: { ...sets[i]!.cardio, ...patch } });
  const update = (i: number, patch: Partial<SetDraft>) => onChange(sets.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const n = (v: number | null) => v ?? 0;
  return (
    <>
      <ol className="preview-sets">
        {sets.map((set, i) => (
          <li key={i} className="preview-set">
            <span className="set-index num">{i + 1}</span>
            {mode === 'weighted' && <NumberField label="kg" step={0.5} value={set.weightKg} onChange={(v) => update(i, { weightKg: n(v) })} />}
            {mode === 'bodyweight' && <NumberField label="lest kg" step={0.5} value={set.addedWeightKg} onChange={(v) => update(i, { addedWeightKg: n(v) })} />}
            {mode !== 'timed' && <NumberField label="reps" value={set.reps} onChange={(v) => update(i, { reps: Math.round(n(v)) })} />}
            {mode === 'timed' && !cardio && <NumberField label="s" step={0.1} value={set.durationSec} onChange={(v) => update(i, { durationSec: n(v) })} />}
            {cardio && <NumberField label="min" step={0.1} value={Math.round((set.durationSec / 60) * 10) / 10} onChange={(v) => update(i, { durationSec: Math.round(n(v) * 60) })} />}
            {profile?.speed && <NumberField label="km/h" step={0.1} value={set.cardio?.speedKmh ?? null} allowEmpty onChange={(v) => setCardio(i, { speedKmh: v ?? 0 })} />}
            {profile?.incline && <NumberField label="incl. %" step={0.5} value={set.cardio?.inclinePct ?? null} allowEmpty onChange={(v) => setCardio(i, { inclinePct: v ?? 0 })} />}
            {profile?.level && <NumberField label="niveau" value={set.cardio?.level ?? null} allowEmpty onChange={(v) => setCardio(i, { level: v ?? 0 })} />}
            {profile?.floors && <NumberField label="étages" value={set.cardio?.floors ?? null} allowEmpty onChange={(v) => setCardio(i, { floors: v ?? 0 })} />}
            {profile?.rounds && <NumberField label="tours" value={set.cardio?.rounds ?? null} allowEmpty onChange={(v) => setCardio(i, { rounds: v ?? 0 })} />}
            {cardio && (profile ? profile.distance : exercise?.tracksDistance) && (
              <NumberField label="km" step={0.01} value={set.distanceMeters ? Math.round(set.distanceMeters / 10) / 100 : null} allowEmpty onChange={(v) => update(i, { distanceMeters: v && v > 0 ? Math.round(v * 1000) : null })} />
            )}
            {mode === 'timed' && !cardio && exercise?.tracksDistance && (
              <NumberField label="m" value={set.distanceMeters} allowEmpty onChange={(v) => update(i, { distanceMeters: v && v > 0 ? Math.round(v) : null })} />
            )}
            {showRpe && (
              <NumberField
                label="Effort"
                step={0.5}
                value={set.rpe}
                allowEmpty
                onChange={(v) => update(i, { rpe: v !== null && v >= 1 && v <= 10 ? v : null })}
              />
            )}
            <button type="button" className="icon-btn icon-btn--plain" aria-label={`Retirer la série ${i + 1}`} onClick={() => onChange(sets.filter((_, k) => k !== i))}>
              <X size={16} />
            </button>
          </li>
        ))}
      </ol>
      {allowAdd && (
        <button type="button" className="btn btn-ghost btn-compact" onClick={() => onChange([...sets, { ...(sets[sets.length - 1] ?? emptyDraft()) }])}>
          <Plus size={16} aria-hidden="true" /> Série
        </button>
      )}
    </>
  );
}
