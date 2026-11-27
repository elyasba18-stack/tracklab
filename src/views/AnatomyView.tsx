import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { X } from 'lucide-react';
import { getExercises } from '../db/database';
import { CATEGORY_LABELS, MUSCLE_LABELS, type MuscleGroup } from '../types/workout';
import { FATIGUE_STATUS_LABELS, exercisesForMuscle, fatigueColor } from '../utils/muscleFatigue';
import { FatigueLegend, MuscleList, MuscleMapSVG, useMuscleFatigue } from '../components/MuscleMapSVG';

const dateFormatter = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

export function AnatomyView() {
  const [selected, setSelected] = useState<MuscleGroup | null>(null);
  const fatigue = useMuscleFatigue();
  const exercises = useLiveQuery(getExercises, []);

  const exerciseById = useMemo(() => new Map((exercises ?? []).map((e) => [e.id, e])), [exercises]);
  const matching = useMemo(
    () => (selected && exercises ? exercisesForMuscle(exercises, selected) : []),
    [exercises, selected],
  );

  const entry = selected ? fatigue?.[selected] : undefined;
  const toggle = (m: MuscleGroup) => setSelected((current) => (current === m ? null : m));

  return (
    <section className="view">
      <header className="view-header">
        <h1 className="title">Anatomie</h1>
      </header>

      <div className="panel panel-pad anatomy-map">
        <MuscleMapSVG fatigue={fatigue} selected={selected} onSelect={toggle} />
        <FatigueLegend />
      </div>

      {selected && (
        <article className="panel muscle-card" aria-live="polite">
          <header className="muscle-card-head">
            <div className="muscle-card-title">
              <span className="eyebrow">Fatigue sur 7 jours</span>
              <h2 className="exercise-name">{MUSCLE_LABELS[selected]}</h2>
            </div>
            <button type="button" className="icon-btn icon-btn--plain" onClick={() => setSelected(null)} aria-label="Fermer la fiche">
              <X size={22} />
            </button>
          </header>
          <div className="muscle-card-metric">
            <span className="muscle-card-percent num" style={{ color: fatigueColor(Math.max(entry?.percent ?? 0, 35)) }}>
              {entry?.percent ?? 0} %
            </span>
            <span className="muted">{entry ? FATIGUE_STATUS_LABELS[entry.status] : '—'}</span>
          </div>
          <p className="muscle-card-last">
            {entry?.lastWorkedAt
              ? `Dernière sollicitation : ${dateFormatter.format(entry.lastWorkedAt)}${
                  entry.lastExerciseId && exerciseById.get(entry.lastExerciseId)
                    ? ` · ${exerciseById.get(entry.lastExerciseId)?.name}`
                    : ''
                }`
              : 'Aucune séance ces 7 derniers jours.'}
          </p>

          <h3 className="section-title muscle-card-subtitle">
            Exercices <span className="num">({matching.length})</span>
          </h3>
          <ul className="list list--bordered">
            {matching.map((e) => (
              <li key={e.id} className="list-row list-row--static">
                <span className="list-row-main">
                  <span className="list-row-title">{e.name}</span>
                  <span className="list-row-sub">
                    {e.muscles[0] === selected ? 'Principal' : 'Secondaire'} · {CATEGORY_LABELS[e.category]}
                  </span>
                </span>
              </li>
            ))}
            {matching.length === 0 && <li className="list-empty muted">Aucun exercice associé.</li>}
          </ul>
        </article>
      )}

      <div className="section">
        <h2 className="section-title">Tous les muscles</h2>
        <MuscleList fatigue={fatigue} selected={selected} onSelect={toggle} />
        <p className="section-note">
          Calcul local : volume des séries validées sur 7 jours, récupération progressive sur 72 h.
        </p>
      </div>
    </section>
  );
}
