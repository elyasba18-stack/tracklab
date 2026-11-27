import { useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronUp, Link2, Plus, X } from 'lucide-react';
import { addExercise, saveTemplate } from '../db/database';
import { DEFAULT_MODE_BY_CATEGORY } from '../db/seed';
import {
  ENVIRONMENT_LABELS,
  TEMPLATE_ENVIRONMENTS,
  type Exercise,
  type ExerciseCategory,
  type TemplateEnvironment,
  type TemplateItem,
  type WorkoutTemplate,
} from '../types/workout';
import { ExercisePicker } from './ExercisePicker';
import { NumberField } from './SetDraftEditor';

/**
 * Créateur / éditeur de modèles personnels (V7). Une seule couche plein écran ; le
 * sélecteur d'exercice la remplace le temps du choix (pas de modale imbriquée).
 */

const defaultItem = (exercise: Exercise, restSec: number): TemplateItem => ({
  exerciseId: exercise.id,
  sets: 3,
  repsMin: exercise.trackingMode === 'timed' ? null : 8,
  repsMax: exercise.trackingMode === 'timed' ? null : exercise.trackingMode === 'bodyweight' ? 15 : 12,
  durationSec: exercise.trackingMode === 'timed' && !exercise.tracksDistance ? 45 : null,
  distanceMeters: exercise.trackingMode === 'timed' && exercise.tracksDistance ? 100 : null,
  restSec,
});

interface TemplateEditorProps {
  /** Modèle personnel à modifier ; absent pour en créer un. */
  initial?: WorkoutTemplate | undefined;
  exercises: readonly Exercise[];
  defaultRestSec: number;
  onClose: () => void;
}

export function TemplateEditor({ initial, exercises, defaultRestSec, onClose }: TemplateEditorProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [environment, setEnvironment] = useState<TemplateEnvironment>(initial?.environment ?? 'gym');
  const [minutes, setMinutes] = useState(initial?.estimatedMinutes ?? 45);
  const [items, setItems] = useState<TemplateItem[]>(initial?.items.map((i) => ({ ...i })) ?? []);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const byId = new Map(exercises.map((e) => [e.id, e]));

  const update = (index: number, patch: Partial<TemplateItem>) => setItems((list) => list.map((it, i) => (i === index ? { ...it, ...patch } : it)));
  const move = (index: number, delta: -1 | 1) =>
    setItems((list) => {
      const next = [...list];
      const target = index + delta;
      if (target < 0 || target >= next.length) return list;
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });

  async function save() {
    try {
      await saveTemplate({ name, environment, estimatedMinutes: minutes, items }, initial?.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Modèle non enregistré.');
    }
  }

  if (picking) {
    return (
      <ExercisePicker
        exercises={exercises}
        onClose={() => setPicking(false)}
        onPick={(exercise) => {
          setItems((list) => [...list, defaultItem(exercise, defaultRestSec)]);
          setPicking(false);
        }}
        onCreate={(exerciseName: string, category: ExerciseCategory) =>
          void addExercise({ name: exerciseName, category, muscles: [], trackingMode: DEFAULT_MODE_BY_CATEGORY[category] }).then((exercise) => {
            setItems((list) => [...list, defaultItem(exercise, defaultRestSec)]);
            setPicking(false);
          })
        }
      />
    );
  }

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={initial ? 'Modifier le modèle' : 'Créer un modèle'}>
      <div className="sheet-head">
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fermer sans enregistrer">
          <ChevronLeft size={24} />
        </button>
        <h2 className="sheet-title">{initial ? 'Modifier le modèle' : 'Nouveau modèle'}</h2>
      </div>

      <div className="sheet-body">
        <label className="section">
          <span className="section-title">Nom</span>
          <input className="text-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Haut du corps maison" maxLength={60} />
        </label>

        <div className="section">
          <span className="section-title">Environnement</span>
          <div className="segmented" role="group" aria-label="Environnement">
            {TEMPLATE_ENVIRONMENTS.map((env) => (
              <button key={env} type="button" className="segment" aria-pressed={environment === env} onClick={() => setEnvironment(env)}>
                {ENVIRONMENT_LABELS[env]}
              </button>
            ))}
          </div>
        </div>

        <div className="section">
          <span className="section-title">Durée estimée</span>
          <div className="panel panel-pad editor-row">
            <NumberField label="minutes" value={minutes} onChange={(v) => setMinutes(Math.round(v ?? minutes))} />
          </div>
        </div>

        <div className="section">
          <span className="section-title">Exercices</span>
          {items.length === 0 && <p className="section-note">Ajoutez les exercices dans l'ordre de la séance.</p>}
          {items.length > 1 && (
            <p className="section-note">
              Circuit : enchaînez plusieurs exercices sans pause ; le repos du dernier s'applique en fin de tour.
            </p>
          )}
          <ul className="panel list">
            {items.map((item, index) => {
              const exercise = byId.get(item.exerciseId);
              const timed = exercise?.trackingMode === 'timed';
              const isLast = index === items.length - 1;
              const chained = Boolean(item.circuit) && !isLast;
              const endsCircuit = !chained && Boolean(items[index - 1]?.circuit);
              return (
                <li
                  key={`${item.exerciseId}-${index}`}
                  className={`editor-item${chained || endsCircuit ? ' editor-item--circuit' : ''}`}
                >
                  <div className="editor-item-head">
                    <span className="set-index num">{index + 1}</span>
                    <span className="editor-item-name">{exercise?.name ?? 'Exercice supprimé'}</span>
                    <button type="button" className="icon-btn icon-btn--plain" onClick={() => move(index, -1)} disabled={index === 0} aria-label="Monter">
                      <ChevronUp size={18} />
                    </button>
                    <button type="button" className="icon-btn icon-btn--plain" onClick={() => move(index, 1)} disabled={index === items.length - 1} aria-label="Descendre">
                      <ChevronDown size={18} />
                    </button>
                    <button type="button" className="icon-btn icon-btn--plain" onClick={() => setItems((l) => l.filter((_, i) => i !== index))} aria-label="Retirer l'exercice">
                      <X size={18} />
                    </button>
                  </div>
                  <div className="editor-row">
                    <NumberField label="séries" value={item.sets} onChange={(v) => update(index, { sets: Math.round(v ?? item.sets) })} />
                    {!timed && <NumberField label="reps min" value={item.repsMin} allowEmpty onChange={(v) => update(index, { repsMin: v === null ? null : Math.round(v) })} />}
                    {!timed && <NumberField label="reps max" value={item.repsMax} allowEmpty onChange={(v) => update(index, { repsMax: v === null ? null : Math.round(v) })} />}
                    {timed && !exercise?.tracksDistance && <NumberField label="durée s" value={item.durationSec} allowEmpty onChange={(v) => update(index, { durationSec: v })} />}
                    {timed && exercise?.tracksDistance && <NumberField label="dist. m" value={item.distanceMeters} allowEmpty onChange={(v) => update(index, { distanceMeters: v })} />}
                    {!chained && (
                      <NumberField
                        label={endsCircuit ? 'repos fin de tour s' : 'repos s'}
                        value={item.restSec}
                        onChange={(v) => update(index, { restSec: Math.round(v ?? item.restSec) })}
                      />
                    )}
                  </div>
                  {!isLast && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={chained}
                      className="circuit-toggle"
                      onClick={() => update(index, { circuit: !chained })}
                    >
                      <Link2 size={16} aria-hidden="true" />
                      <span>Enchaîner avec le suivant (circuit)</span>
                      <span className="switch" aria-hidden="true" />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <button type="button" className="btn btn-ghost btn-block" onClick={() => setPicking(true)}>
            <Plus size={20} aria-hidden="true" /> Ajouter un exercice
          </button>
        </div>

        {error && <p className="section-note error" role="alert">{error}</p>}
        <button type="button" className="btn btn-primary btn-block" onClick={() => void save()}>
          Enregistrer le modèle
        </button>
      </div>
    </div>
  );
}
