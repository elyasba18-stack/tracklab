import { useState } from 'react';
import { addExercise } from '../db/database';
import {
  ENVIRONMENT_LABELS,
  MUSCLE_GROUPS,
  MUSCLE_LABELS,
  TEMPLATE_ENVIRONMENTS,
  type Exercise,
  type ExerciseCategory,
  type MuscleGroup,
  type TemplateEnvironment,
  type TrackingMode,
} from '../types/workout';

/**
 * « + Nouvel exercice » (V8) : nom, lieu, modalité, muscle principal et secondaires.
 * Les muscles alimentent la carte Anatomie et la fatigue 72 h.
 */

const MODE_LABELS: Record<TrackingMode, string> = {
  weighted: 'Charge',
  bodyweight: 'Poids du corps',
  timed: 'Chrono',
};

/** Catégorie déduite de la modalité (filtres du sélecteur). */
const CATEGORY_BY_MODE: Record<TrackingMode, ExerciseCategory> = {
  weighted: 'free-weight',
  bodyweight: 'bodyweight',
  timed: 'cardio',
};

interface ExerciseCreatorProps {
  initialName?: string;
  onCreated: (exercise: Exercise) => void;
  onCancel: () => void;
}

export function ExerciseCreator({ initialName = '', onCreated, onCancel }: ExerciseCreatorProps) {
  const [name, setName] = useState(initialName);
  const [environment, setEnvironment] = useState<TemplateEnvironment>('gym');
  const [mode, setMode] = useState<TrackingMode>('weighted');
  const [tracksDistance, setTracksDistance] = useState(false);
  const [primary, setPrimary] = useState<MuscleGroup | null>(null);
  const [secondary, setSecondary] = useState<MuscleGroup[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    if (!name.trim()) return setError('Donnez un nom à l’exercice.');
    if (!primary) return setError('Choisissez le muscle principal.');
    try {
      const exercise = await addExercise({
        name,
        category: CATEGORY_BY_MODE[mode],
        muscles: [primary, ...secondary.filter((m) => m !== primary)],
        trackingMode: mode,
        tracksDistance: mode === 'timed' && tracksDistance,
        environment,
      });
      onCreated(exercise);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Exercice non créé.');
    }
  }

  return (
    <div className="creator">
      <label className="section">
        <span className="section-title">Nom</span>
        <input className="text-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom de l'exercice" maxLength={60} />
      </label>

      <div className="section">
        <span className="section-title">Lieu</span>
        <div className="segmented" role="group" aria-label="Lieu">
          {TEMPLATE_ENVIRONMENTS.map((env) => (
            <button key={env} type="button" className="segment" aria-pressed={environment === env} onClick={() => setEnvironment(env)}>
              {ENVIRONMENT_LABELS[env]}
            </button>
          ))}
        </div>
      </div>

      <div className="section">
        <span className="section-title">Modalité</span>
        <div className="segmented" role="group" aria-label="Modalité">
          {(Object.keys(MODE_LABELS) as TrackingMode[]).map((m) => (
            <button key={m} type="button" className="segment" aria-pressed={mode === m} onClick={() => setMode(m)}>
              {MODE_LABELS[m]}
            </button>
          ))}
        </div>
        {mode === 'timed' && (
          <button type="button" role="switch" aria-checked={tracksDistance} className="circuit-toggle" onClick={() => setTracksDistance((v) => !v)}>
            <span>Saisir aussi une distance (course, rameur…)</span>
            <span className="switch" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="section">
        <span className="section-title">Muscle principal</span>
        <div className="chip-grid" role="group" aria-label="Muscle principal">
          {MUSCLE_GROUPS.map((m) => (
            <button
              key={m}
              type="button"
              className="chip"
              aria-pressed={primary === m}
              onClick={() => {
                setPrimary(m);
                setSecondary((list) => list.filter((x) => x !== m));
              }}
            >
              {MUSCLE_LABELS[m]}
            </button>
          ))}
        </div>
      </div>

      <div className="section">
        <span className="section-title">Muscles secondaires</span>
        <div className="chip-grid" role="group" aria-label="Muscles secondaires">
          {MUSCLE_GROUPS.filter((m) => m !== primary).map((m) => (
            <button
              key={m}
              type="button"
              className="chip chip--secondary"
              aria-pressed={secondary.includes(m)}
              onClick={() => setSecondary((list) => (list.includes(m) ? list.filter((x) => x !== m) : [...list, m]))}
            >
              {MUSCLE_LABELS[m]}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="section-note error" role="alert">{error}</p>}
      {!primary && !error && <p className="section-note">Choisissez le muscle principal : il place l'exercice sur la silhouette et dans la fatigue.</p>}
      <div className="button-row">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void create()} disabled={!primary || !name.trim()}>
          Créer l'exercice
        </button>
      </div>
    </div>
  );
}
