import { useState } from 'react';
import { addExercise } from '../db/database';
import {
  ENVIRONMENT_LABELS,
  TEMPLATE_ENVIRONMENTS,
  muscleDisplayLabel,
  type Exercise,
  type ExerciseCategory,
  type TemplateEnvironment,
  type TrackingMode,
} from '../types/workout';
import { MUSCLE_ROLES, musclesWithRole, orderedMuscles, type MuscleRole, type MuscleRoles } from '../utils/muscleRoles';
import { MuscleRoleGrid } from './MuscleRoleGrid';

const ROLE_TITLES: Readonly<Record<MuscleRole, string>> = {
  primary: 'Principal',
  secondary: 'Secondaires',
  tertiary: 'Stabilisateurs',
};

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
  // V12.2.1 : principal, secondaire et stabilisateur par faisceau.
  const [roles, setRoles] = useState<MuscleRoles>({});
  const hasPrimary = Object.values(roles).includes('primary');
  const [error, setError] = useState<string | null>(null);

  async function create() {
    if (!name.trim()) return setError('Donnez un nom à l’exercice.');
    if (!hasPrimary) return setError('Choisissez au moins un faisceau principal.');
    try {
      const exercise = await addExercise({
        name,
        category: CATEGORY_BY_MODE[mode],
        muscles: orderedMuscles(roles),
        muscleRoles: roles,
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
        <span className="section-title">Muscles sollicités</span>
        {/* V12.2.1 : faisceaux détaillés, rangés par groupe puis par muscle (référentiel unique). */}
        <dl className="role-summary">
          {MUSCLE_ROLES.map((role) => {
            const muscles = musclesWithRole(roles, role);
            return (
              <div key={role} className={`role-summary-row role-summary-row--${role}`}>
                <dt>{ROLE_TITLES[role]}</dt>
                <dd>{muscles.length ? muscles.map(muscleDisplayLabel).join(', ') : '—'}</dd>
              </div>
            );
          })}
        </dl>
        <MuscleRoleGrid
          roles={roles}
          label="Faisceaux sollicités par l'exercice"
          onChange={(next) => {
            setError(null);
            setRoles(next);
          }}
        />
        <p className="section-note">Toucher : stabilisateur (22 %) → secondaire (50 %) → principal (100 %) → non sollicité.</p>
      </div>

      {error && <p className="section-note error" role="alert">{error}</p>}
      {!hasPrimary && !error && <p className="section-note">Choisissez au moins un faisceau principal (trois touchers) : il place l'exercice sur la silhouette et dans la fatigue.</p>}
      <div className="button-row">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Annuler
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void create()} disabled={!hasPrimary || !name.trim()}>
          Créer l'exercice
        </button>
      </div>
    </div>
  );
}
