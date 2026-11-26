import { useMemo, useState } from 'react';
import { ChevronLeft, Plus, Search } from 'lucide-react';
import {
  CATEGORY_LABELS,
  EXERCISE_CATEGORIES,
  MUSCLE_LABELS,
  type Exercise,
  type ExerciseCategory,
} from '../types/workout';

const normalize = (s: string): string =>
  s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

interface ExercisePickerProps {
  exercises: readonly Exercise[];
  onPick: (exercise: Exercise) => void;
  onCreate: (name: string, category: ExerciseCategory) => void;
  onClose: () => void;
}

/** Écran plein (une seule couche, pas de modale imbriquée) de sélection d'exercice. */
export function ExercisePicker({ exercises, onPick, onCreate, onClose }: ExercisePickerProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<ExerciseCategory | null>(null);

  const results = useMemo(() => {
    const q = normalize(query);
    return exercises.filter(
      (e) => (category === null || e.category === category) && (q === '' || normalize(e.name).includes(q)),
    );
  }, [exercises, query, category]);

  const trimmed = query.trim();
  const exactMatch = exercises.some((e) => normalize(e.name) === normalize(trimmed));

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Choisir un exercice">
      <div className="sheet-head">
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Retour">
          <ChevronLeft size={24} />
        </button>
        <label className="search">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            placeholder="Rechercher un exercice"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            enterKeyHint="search"
            aria-label="Rechercher un exercice"
          />
        </label>
      </div>

      <div className="sheet-body">
        <div className="chips" role="group" aria-label="Filtrer par catégorie">
          <button type="button" className="chip" aria-pressed={category === null} onClick={() => setCategory(null)}>
            Tous
          </button>
          {EXERCISE_CATEGORIES.map((c) => (
            <button key={c} type="button" className="chip" aria-pressed={category === c} onClick={() => setCategory(c)}>
              {CATEGORY_LABELS[c]}
            </button>
          ))}
        </div>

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
              <button type="button" className="list-row" onClick={() => onCreate(trimmed, category ?? 'free-weight')}>
                <Plus size={20} className="accent" aria-hidden="true" />
                <span className="list-row-main">
                  <span className="list-row-title accent">Créer « {trimmed} »</span>
                  <span className="list-row-sub">{CATEGORY_LABELS[category ?? 'free-weight']}</span>
                </span>
              </button>
            </li>
          )}
          {results.length === 0 && trimmed === '' && <li className="list-empty muted">Aucun exercice.</li>}
        </ul>
      </div>
    </div>
  );
}
