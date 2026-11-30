import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Equal, X } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getWorkoutExerciseMuscles, setWorkoutExerciseMuscles } from '../db/database';
import { MUSCLE_LABELS, MUSCLE_PARENTS, MUSCLE_SHORT_LABELS } from '../types/workout';
import {
  MUSCLE_ROLE_LABELS,
  MUSCLE_ROLE_WEIGHTS,
  MUSCLE_ROLES,
  musclesWithRole,
  nextRole,
  sameRoles,
  type MuscleRole,
  type MuscleRoles,
} from '../utils/muscleRoles';

/**
 * Réglage anatomique d'un exercice (V8.4, 3 niveaux en V9.1) : muscles réellement
 * sollicités sur cette séance. Un toucher fait passer un muscle de « non sollicité » à
 * stabilisateur (22 %), secondaire (50 %), principal (100 %), puis de nouveau non sollicité.
 * « Appliquer à cette séance » met à jour la fatigue 72 h aussitôt ; l'option
 * « Mémoriser » en fait aussi le réglage par défaut de l'exercice (IndexedDB).
 */

/** Bouton discret « deux traits » ouvrant le réglage (48 px, pas d'engrenage). */
export function MuscleButton({ exerciseName, onOpen }: { exerciseName: string; onOpen: () => void }) {
  return (
    <button type="button" className="icon-btn icon-btn--plain muscle-btn" onClick={onOpen} aria-label={`Muscles sollicités : ${exerciseName}`}>
      <Equal size={20} strokeWidth={2.25} />
    </button>
  );
}

const SECTION_LABELS: Readonly<Record<MuscleRole, string>> = {
  primary: 'Principaux',
  secondary: 'Secondaires',
  tertiary: 'Stabilisateurs',
};
const percent = (role: MuscleRole) => `${Math.round(MUSCLE_ROLE_WEIGHTS[role] * 100)} %`;

interface MuscleSheetProps {
  workoutId: string;
  exerciseId: string;
  exerciseName: string;
  onClose: (message?: string) => void;
}

export function MuscleSheet({ workoutId, exerciseId, exerciseName, onClose }: MuscleSheetProps) {
  const data = useLiveQuery(() => getWorkoutExerciseMuscles(workoutId, exerciseId), [workoutId, exerciseId]);
  const [roles, setRoles] = useState<MuscleRoles>({});
  const [remember, setRemember] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!data || loaded) return;
    setRoles(data.roles);
    setLoaded(true);
  }, [data, loaded]);

  useEffect(() => {
    sheet.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const isDefault = data ? sameRoles(roles, data.defaultRoles) : true;

  async function apply() {
    if (!Object.values(roles).includes('primary')) {
      setError('Choisissez au moins un muscle principal.');
      return;
    }
    try {
      await setWorkoutExerciseMuscles(workoutId, exerciseId, roles, { remember });
      onClose(remember ? `Muscles de « ${exerciseName} » appliqués et mémorisés.` : `Muscles de « ${exerciseName} » appliqués à cette séance.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Réglage non enregistré.');
    }
  }

  return createPortal(
    <>
      <button type="button" className="muscle-sheet-backdrop" aria-label="Fermer sans appliquer" onClick={() => onClose()} />
      <div ref={sheet} className="muscle-sheet" role="dialog" aria-modal="true" aria-labelledby="muscle-sheet-title" tabIndex={-1}>
        <div className="muscle-sheet-head">
          <span className="list-row-main">
            <h2 id="muscle-sheet-title" className="muscle-sheet-title">
              {exerciseName}
            </h2>
            <span className="muted">Muscles sollicités sur cette séance</span>
          </span>
          <button type="button" className="icon-btn icon-btn--plain" onClick={() => onClose()} aria-label="Fermer sans appliquer">
            <X size={20} />
          </button>
        </div>

        <div className="muscle-sheet-body">
          <dl className="role-summary">
            {MUSCLE_ROLES.map((role) => {
              const muscles = musclesWithRole(roles, role);
              return (
                <div key={role} className={`role-summary-row role-summary-row--${role}`}>
                  <dt>
                    {SECTION_LABELS[role]} <span className="num">· {percent(role)}</span>
                  </dt>
                  <dd>{muscles.length ? muscles.map((m) => MUSCLE_LABELS[m]).join(', ') : '—'}</dd>
                </div>
              );
            })}
          </dl>

          <div className="section">
            <span className="section-title">Touchez un faisceau pour changer son niveau</span>
            <div className="chip-groups" role="group" aria-label="Faisceaux sollicités">
              {/* V12 : faisceaux rangés par groupe. */}
              {MUSCLE_PARENTS.map((group) => (
                <div key={group.id} className="chip-group">
                  <span className="chip-group-title">{group.label}</span>
                  <div className="chip-grid">
                      {group.muscles.map((m) => {
                    const role = roles[m];
                    return (
                      <button
                        key={m}
                        type="button"
                        className="chip chip--role"
                        data-role={role ?? 'none'}
                        aria-label={`${MUSCLE_LABELS[m]} : ${role ? `${MUSCLE_ROLE_LABELS[role]} (${percent(role)})` : 'non sollicité'}. Toucher pour changer.`}
                        onClick={() => {
                          setError(null);
                          setRoles((current) => {
                            const next = { ...current };
                            const value = nextRole(current[m]);
                            if (value) next[m] = value;
                            else delete next[m];
                            return next;
                          });
                        }}
                      >
                        {MUSCLE_SHORT_LABELS[m]}
                        {role && <span className="chip-role num"> {percent(role)}</span>}
                      </button>
                    );
                  })}
                  </div>
                </div>
              ))}
            </div>
            <p className="section-note">Non sollicité → stabilisateur (22 %) → secondaire (50 %) → principal (100 %) → non sollicité, dans la fatigue 72 h.</p>
          </div>

          <button type="button" role="switch" aria-checked={remember} className="circuit-toggle" onClick={() => setRemember((v) => !v)}>
            <span>Mémoriser aussi pour mes prochaines séances sur cet exercice</span>
            <span className="switch" aria-hidden="true" />
          </button>

          {data && !isDefault && (
            <button type="button" className="btn btn-ghost btn-block" onClick={() => setRoles(data.defaultRoles)}>
              Revenir aux muscles par défaut
            </button>
          )}

          {error && (
            <p className="section-note error" role="alert">
              {error}
            </p>
          )}
          <div className="button-row">
            <button type="button" className="btn btn-ghost" onClick={() => onClose()}>
              Annuler
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void apply()} disabled={!loaded}>
              Appliquer à cette séance
            </button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}
