import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getCardioSets, getExercises } from '../db/database';
import {
  cardioProfile,
  cardioWeek,
  formatCardioDetails,
  formatCardioTotals,
  formatKm,
  machineSummaries,
  startOfWeek,
  WEEKLY_CARDIO_GOAL_MIN,
  cardioTotals,
} from '../utils/cardio';
import { formatDuration, formatKg } from '../utils/metrics';
import { formatRelativeDay } from '../utils/pickerHistory';
import { Disclosure } from './Disclosure';
import { ProgressChart } from './ProgressChart';
import { PALETTE } from '../theme';

const STEEL = PALETTE.steel;
const WEEK_MS = 7 * 86_400_000;
const shortDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });

/** Écart de minutes avec la semaine passée : « +20 min vs sem. passée ». */
function weekChange(thisMin: number, lastMin: number): string {
  if (lastMin === 0) return thisMin > 0 ? 'Rien la semaine passée' : '';
  const d = thisMin - lastMin;
  return d === 0 ? 'Comme la semaine passée' : `${d > 0 ? '+' : '−'}${Math.abs(d)} min vs sem. passée`;
}

/**
 * Cardio en salle (V12.2), onglet Progression : minutes de la semaine face au repère OMS
 * (150 min), distance et calories, courbe des 8 dernières semaines, puis chaque machine avec
 * sa dernière séance et ses meilleures marques. Tout vient du Carnet.
 */
export function CardioSection({ onStartWorkout }: { onStartWorkout: () => void }) {
  const sets = useLiveQuery(getCardioSets, []);
  const exercises = useLiveQuery(getExercises, []);
  const now = Date.now();

  const data = useMemo(() => {
    if (!sets || !exercises) return null;
    const week = cardioWeek(sets, now);
    const machines = machineSummaries(sets);
    const monday = startOfWeek(now);
    const weeks = Array.from({ length: 8 }, (_, i) => {
      const from = monday - (7 - i) * WEEK_MS;
      const to = from + WEEK_MS;
      return { x: from, y: Math.round(cardioTotals(sets.filter((s) => s.at >= from && s.at < to)).durationSec / 60) };
    });
    return { week, machines, weeks, byId: new Map(exercises.map((e) => [e.id, e])) };
    // `now` change à chaque rendu : recalcul seulement quand le Carnet change.
  }, [sets, exercises]);

  if (!data) return null;
  const { week, machines, weeks, byId } = data;
  const thisMin = Math.round(week.thisWeek.durationSec / 60);
  const lastMin = Math.round(week.lastWeek.durationSec / 60);

  return (
    <Disclosure title="Cardio" meta={machines.length ? `${thisMin} / ${WEEKLY_CARDIO_GOAL_MIN} min cette semaine` : 'Aucune séance'}>
      {machines.length === 0 ? (
        <div className="panel empty">
          <p className="empty-title">Aucun cardio enregistré</p>
          <p className="muted">Tapis, vélo, rameur, elliptique : ajoutez du cardio à une séance pour suivre vos minutes et vos distances.</p>
          <button type="button" className="btn btn-primary" onClick={onStartWorkout}>
            Aller à la séance
          </button>
        </div>
      ) : (
        <>
          <div className="panel panel-pad">
            <p className="copilot-title num">
              {thisMin} min <span className="muted">sur {WEEKLY_CARDIO_GOAL_MIN} min conseillées</span>
            </p>
            <span
              className="cardio-week-goal"
              role="progressbar"
              aria-label="Minutes de cardio de la semaine, sur 150 conseillées"
              aria-valuemin={0}
              aria-valuemax={WEEKLY_CARDIO_GOAL_MIN}
              aria-valuenow={Math.min(WEEKLY_CARDIO_GOAL_MIN, thisMin)}
            >
              <span style={{ transform: `scaleX(${week.goalRatio})` }} />
            </span>
            <p className="section-note">
              {[weekChange(thisMin, lastMin), 'Repère OMS : 150 min d’endurance modérée par semaine.'].filter(Boolean).join(' · ')}
            </p>
          </div>
          <div className="panel kpis">
            <div className="kpi">
              <span className="kpi-value num">{week.thisWeek.distanceMeters > 0 ? formatKm(week.thisWeek.distanceMeters) : '—'}</span>
              <span className="kpi-label">Distance (semaine)</span>
            </div>
            <div className="kpi">
              <span className="kpi-value num">{week.thisWeek.calories > 0 ? `${week.thisWeek.calories} kcal` : '—'}</span>
              <span className="kpi-label">Calories (semaine)</span>
            </div>
            <div className="kpi">
              <span className="kpi-value num">{week.thisWeek.count}</span>
              <span className="kpi-label">Bloc{week.thisWeek.count > 1 ? 's' : ''} de cardio</span>
            </div>
          </div>
          <div className="panel panel-pad bio-chart">
            <ProgressChart
              ariaLabel="Minutes de cardio par semaine, sur 8 semaines"
              series={[{ id: 'cardio-min', points: weeks, color: STEEL, strokeWidth: 2.5, showDots: true }]}
              formatY={(v) => `${Math.round(v)} min`}
              formatX={(x) => shortDate.format(x)}
              emptyMessage="Une semaine de cardio suffit pour démarrer la courbe."
            />
            <p className="section-note">Minutes de cardio par semaine (semaine du lundi).</p>
          </div>
          <ul className="panel list">
            {machines.map((m) => {
              const exercise = byId.get(m.exerciseId);
              if (!exercise) return null;
              const profile = cardioProfile(exercise);
              const lastLine = [formatCardioTotals(cardioTotals([m.last])), formatCardioDetails(m.last, profile)].filter(Boolean).join(' · ');
              const best = m.bestDistance
                ? `Record ${formatKm(m.bestDistance)}`
                : `Record ${formatDuration(Math.round(m.longestSec))}`;
              return (
                <li key={m.exerciseId} className="list-row list-row--static">
                  <span className="list-row-main">
                    <span className="list-row-title">{exercise.name}</span>
                    <span className="list-row-sub num picker-last">
                      Dernière : {lastLine} ({formatRelativeDay(m.last.at, now)})
                    </span>
                    {m.bestSpeedKmh !== null && (
                      <span className="list-row-sub num">Meilleure vitesse moyenne : {formatKg(Math.round(m.bestSpeedKmh * 10) / 10)} km/h</span>
                    )}
                  </span>
                  <span className="list-row-value num">{best}</span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Disclosure>
  );
}
