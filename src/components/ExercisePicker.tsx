import { useMemo, useState } from 'react';
import { ChevronLeft, PersonStanding, Plus, Search, X } from 'lucide-react';
import { CATEGORY_LABELS, MUSCLE_LABELS, type Exercise, type ExerciseCategory, type MuscleGroup } from '../types/workout';
import { exercisesForMuscle, type MuscleFatigueMap } from '../utils/muscleFatigue';
import { MUSCLE_FILTERS, normalizeSearch, searchExercises, type MuscleFilter } from '../utils/exerciseSearch';
import { MuscleMapSVG } from './MuscleMapSVG';
import { ExerciseCreator } from './ExerciseCreator';


interface ExercisePickerProps {
  exercises: readonly Exercise[];
  onPick: (exercise: Exercise) => void;
  onCreate: (name: string, category: ExerciseCategory) => void;
  onClose: () => void;
  /** Fatigue actuelle, pour colorer la carte musculaire. */
  fatigue?: MuscleFatigueMap | undefined;
}

/** Écran plein (une seule couche, pas de modale imbriquée) de sélection d'exercice. */
export function ExercisePicker({ exercises, onPick, onCreate, onClose, fatigue }: ExercisePickerProps) {
  const [query, setQuery] = useState('');
  // V11.5 : groupe musculaire (puces) combinable avec la recherche et la carte.
  const [group, setGroup] = useState<MuscleFilter | null>(null);
  const [muscle, setMuscle] = useState<MuscleGroup | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [creating, setCreating] = useState(false);

  const results = useMemo(() => {
    const pool = muscle ? exercisesForMuscle(exercises, muscle) : exercises;
    return searchExercises(pool, query, group);
  }, [exercises, query, group, muscle]);

  const trimmed = query.trim();
  const exactMatch = exercises.some((e) => normalizeSearch(e.name) === normalizeSearch(trimmed));
  const createCategory: ExerciseCategory = group === 'cardio' ? 'cardio' : 'free-weight';

  return (
    <div className="sheet sheet--picker" role="dialog" aria-modal="true" aria-label="Choisir un exercice">
      <div className="sheet-head">
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Retour">
          <ChevronLeft size={24} />
        </button>
        <label className="search">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            placeholder="Exercice, muscle ou matériel"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            enterKeyHint="search"
            aria-label="Rechercher un exercice"
          />
        </label>
        <button
          type="button"
          className={`icon-btn${showMap ? ' icon-btn--active' : ''}`}
          aria-pressed={showMap}
          aria-label="Choisir par muscle"
          onClick={() => setShowMap((v) => !v)}
        >
          <PersonStanding size={24} />
        </button>
      </div>

      {creating ? (
        <div className="sheet-body">
          <h2 className="sheet-title">Nouvel exercice</h2>
          <ExerciseCreator initialName={query.trim()} onCreated={onPick} onCancel={() => setCreating(false)} />
        </div>
      ) : (
      <div className="sheet-body">
        <button type="button" className="btn btn-glass btn-block" onClick={() => setCreating(true)}>
          <Plus size={20} aria-hidden="true" /> Nouvel exercice
        </button>
        {showMap && (
          <div className="panel panel-pad">
            <MuscleMapSVG
              compact
              fatigue={fatigue}
              selected={muscle}
              onSelect={(m) => setMuscle((current) => (current === m ? null : m))}
            />
          </div>
        )}
        {muscle && (
          <button type="button" className="chip chip--filter" aria-pressed="true" onClick={() => setMuscle(null)} aria-label={`Retirer le filtre ${MUSCLE_LABELS[muscle]}`}>
            {MUSCLE_LABELS[muscle]}
            <X size={16} aria-hidden="true" />
          </button>
        )}
        <div className="chips" role="group" aria-label="Filtrer par groupe musculaire">
          <button type="button" className="chip" aria-pressed={group === null} onClick={() => setGroup(null)}>
            Tous
          </button>
          {MUSCLE_FILTERS.map((f) => (
            <button key={f.id} type="button" className="chip" aria-pressed={group === f.id} onClick={() => setGroup(group === f.id ? null : f.id)}>
              {f.label}
            </button>
          ))}
        </div>
        <p className="section-note picker-count num" aria-live="polite">
          {results.length} exercice{results.length > 1 ? 's' : ''}
        </p>

        <ul className="panel list">
          {results.map((e) => (
            <li key={e.id}>
              <button type="button" className="list-row" onClick={() => onPick(e)}>
                <span className="list-row-main">
                  <span className="list-row-title">{e.name}</span>
                  <span className="list-row-sub">
                    {e.muscles.length > 0 ? e.muscles.map((m) => MUSCLE_LABELS[m]).join(' · ') : CATEGORY_LABELS[e.category]}
                  </span>
                </span>
              </button>
            </li>
          ))}
          {trimmed !== '' && !exactMatch && (
            <li>
              <button type="button" className="list-row" onClick={() => onCreate(trimmed, createCategory)}>
                <Plus size={20} className="accent" aria-hidden="true" />
                <span className="list-row-main">
                  <span className="list-row-title accent">Créer « {trimmed} »</span>
                  <span className="list-row-sub">{CATEGORY_LABELS[createCategory]}</span>
                </span>
              </button>
            </li>
          )}
          {results.length === 0 && trimmed === '' && <li className="list-empty muted">Aucun exercice dans ce groupe.</li>}
        </ul>
      </div>
      )}
    </div>
  );
}
