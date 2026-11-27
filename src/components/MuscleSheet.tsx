import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Equal, X } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getWorkoutExerciseMuscles, setWorkoutExerciseMuscles } from '../db/database';
import { MUSCLE_GROUPS, MUSCLE_LABELS, type MuscleGroup } from '../types/workout';

/**
 * Réglage anatomique d'un exercice (V8.4) : muscles réellement sollicités sur cette
 * séance. « Appliquer à cette séance » met à jour la fatigue 72 h aussitôt ; l'option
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

interface MuscleSheetProps {
  workoutId: string;
  exerciseId: string;
  exerciseName: string;
  onClose: (message?: string) => void;
}

export function MuscleSheet({ workoutId, exerciseId, exerciseName, onClose }: MuscleSheetProps) {
  const data = useLiveQuery(() => getWorkoutExerciseMuscles(workoutId, exerciseId), [workoutId, exerciseId]);
  const [primary, setPrimary] = useState<MuscleGroup | null>(null);
  const [secondary, setSecondary] = useState<MuscleGroup[]>([]);
  const [remember, setRemember] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!data || loaded) return;
    setPrimary(data.muscles[0] ?? null);
    setSecondary(data.muscles.slice(1));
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

  const selection = primary ? [primary, ...secondary.filter((m) => m !== primary)] : secondary;
  const isDefault = data ? selection.join() === data.defaults.join() : true;

  async function apply() {
    if (!primary) {
      setError('Choisissez le muscle principal.');
      return;
    }
    try {
      await setWorkoutExerciseMuscles(workoutId, exerciseId, selection, { remember });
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
                    setError(null);
                  }}
                >
                  {MUSCLE_LABELS[m]}
                </button>
              ))}
            </div>
          </div>

          <div className="section">
            <span className="section-title">Muscles secondaires / ressentis</span>
            <div className="chip-grid" role="group" aria-label="Muscles secondaires ou ressentis">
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
            <p className="section-note">Touchez un muscle pour l’ajouter ou le retirer. Principal = charge complète, secondaire = moitié, dans la fatigue 72 h.</p>
          </div>

          <button type="button" role="switch" aria-checked={remember} className="circuit-toggle" onClick={() => setRemember((v) => !v)}>
            <span>Mémoriser aussi pour mes prochaines séances sur cet exercice</span>
            <span className="switch" aria-hidden="true" />
          </button>

          {data && !isDefault && (
            <button
              type="button"
              className="btn btn-ghost btn-block"
              onClick={() => {
                setPrimary(data.defaults[0] ?? null);
                setSecondary(data.defaults.slice(1));
              }}
            >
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
