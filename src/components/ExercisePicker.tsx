import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronLeft, PersonStanding, Plus, Search, X } from 'lucide-react';
import { CATEGORY_LABELS, mapMuscleInfo, MUSCLE_LABELS, MUSCLE_SHORT_LABELS, musclesOfParent, type Exercise, type MapMuscle, type MuscleGroup } from '../types/workout';
import { exercisesForMuscles, type MuscleFatigueMap } from '../utils/muscleFatigue';
import { musclesSummary } from '../utils/muscleRoles';
import { MUSCLE_FILTERS, normalizeSearch, searchExercises, type MuscleFilter } from '../utils/exerciseSearch';
import { formatLastPerformance, lastDoneMap, splitByHistory } from '../utils/pickerHistory';
import { getExerciseReferences } from '../db/database';
import { MuscleMapSVG } from './MuscleMapSVG';
import { ExerciseCreator } from './ExerciseCreator';


const parentLabel = (id: MapMuscle) => mapMuscleInfo(id).label;

interface ExercisePickerProps {
  exercises: readonly Exercise[];
  onPick: (exercise: Exercise) => void;
  onClose: () => void;
  /** Fatigue actuelle, pour colorer la carte musculaire. */
  fatigue?: MuscleFatigueMap | undefined;
  /** Groupe choisi à l'ouverture (V12.2 : « Ajouter du cardio »). */
  initialGroup?: MuscleFilter | null;
}

/** Écran plein (une seule couche, pas de modale imbriquée) de sélection d'exercice. */
export function ExercisePicker({ exercises, onPick, onClose, fatigue, initialGroup = null }: ExercisePickerProps) {
  const [query, setQuery] = useState('');
  // V11.5 : groupe musculaire (puces) combinable avec la recherche et la carte.
  const [group, setGroupState] = useState<MuscleFilter | null>(initialGroup);
  // V12.2.1 : faisceau précis du groupe choisi (« Deltoïde latéral »), en principal ou secondaire.
  const [head, setHead] = useState<MuscleGroup | null>(null);
  const setGroup = (g: MuscleFilter | null) => {
    setGroupState(g);
    setHead(null);
  };
  const heads = group && group !== 'cardio' ? musclesOfParent(group) : [];
  // V12.0.1 : muscle touché sur le schéma (ses faisceaux en principal ou secondaire).
  const [muscle, setMuscle] = useState<MapMuscle | null>(null);
  const [showMap, setShowMap] = useState(false);
  const [creating, setCreating] = useState(false);

  const results = useMemo(() => {
    let pool: readonly Exercise[] = muscle ? exercisesForMuscles(exercises, mapMuscleInfo(muscle).muscles) : exercises;
    if (head) pool = exercisesForMuscles(pool, [head]);
    return searchExercises(pool, query, group);
  }, [exercises, query, group, muscle, head]);

  // V12.1 : historique réel (une lecture du Carnet, recalculée à chaque changement de la base).
  const references = useLiveQuery(getExerciseReferences, []);
  const lastAt = useMemo(() => lastDoneMap(references), [references]);
  const trimmed = query.trim();
  // Groupe choisi (puce ou silhouette) sans recherche : « Mes exercices » d'abord (du plus récent
  // au plus ancien), puis « Autres exercices » par ordre alphabétique ; une seule liste
  // alphabétique si aucun n'a encore été fait. Avec une recherche : tri par pertinence.
  const sections = useMemo(() => {
    if ((group === null && muscle === null && head === null) || trimmed !== '') return null;
    return splitByHistory(results, lastAt);
  }, [results, lastAt, group, muscle, head, trimmed]);
  const now = Date.now();

  const row = (e: Exercise) => {
    const last = references?.get(e.id)?.last;
    return (
      <li key={e.id}>
        <button type="button" className="list-row" onClick={() => onPick(e)}>
          <span className="list-row-main">
            <span className="list-row-title">
              {e.name}
              {/* V12.2 : nom anglais usuel, discret, s'il n'est pas déjà dans le nom. */}
              {e.aliases?.[0] && !normalizeSearch(e.name).includes(normalizeSearch(e.aliases[0])) && <span className="picker-alias"> · {e.aliases[0]}</span>}
            </span>
            <span className="list-row-sub">{e.muscles.length > 0 ? musclesSummary(e) : CATEGORY_LABELS[e.category]}</span>
            {last && <span className="list-row-sub num picker-last">{formatLastPerformance(last, e.trackingMode, now)}</span>}
          </span>
        </button>
      </li>
    );
  };
  const exactMatch = exercises.some((e) => normalizeSearch(e.name) === normalizeSearch(trimmed));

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
          <button type="button" className="chip chip--filter" aria-pressed="true" onClick={() => setMuscle(null)} aria-label={`Retirer le filtre ${parentLabel(muscle)}`}>
            {parentLabel(muscle)}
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
        {heads.length > 1 && (
          <div className="chips chips--heads" role="group" aria-label="Filtrer par faisceau">
            {heads.map((m) => (
              <button key={m} type="button" className="chip chip--secondary" aria-pressed={head === m} aria-label={MUSCLE_LABELS[m]} onClick={() => setHead(head === m ? null : m)}>
                {MUSCLE_SHORT_LABELS[m]}
              </button>
            ))}
          </div>
        )}
        <p className="section-note picker-count num" aria-live="polite">
          {results.length} exercice{results.length > 1 ? 's' : ''}
        </p>

        {sections && sections.recent.length > 0 && (
          <>
            <h3 className="ref-group-title picker-section">Mes exercices</h3>
            <ul className="panel list">{sections.recent.map(row)}</ul>
            <h3 className="ref-group-title picker-section">Autres exercices</h3>
          </>
        )}
        <ul className="panel list">
          {(sections ? sections.others : results).map(row)}
          {trimmed !== '' && !exactMatch && (
            <li>
              <button type="button" className="list-row" onClick={() => setCreating(true)}>
                <Plus size={20} className="accent" aria-hidden="true" />
                <span className="list-row-main">
                  <span className="list-row-title accent">Créer « {trimmed} »</span>
                  <span className="list-row-sub">Choisir son muscle principal</span>
                </span>
              </button>
            </li>
          )}
          {results.length === 0 && trimmed === '' && <li className="list-empty muted">Aucun exercice dans ce groupe.</li>}
          {sections && sections.recent.length > 0 && sections.others.length === 0 && (
            <li className="list-empty muted">Tous les exercices de ce groupe ont déjà été faits.</li>
          )}
        </ul>
      </div>
      )}
    </div>
  );
}
