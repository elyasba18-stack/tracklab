import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Trash2 } from 'lucide-react';
import {
  deleteBodyMetric,
  getBodyMetrics,
  getEffectiveBodyweight,
  getExerciseHistory,
  getExercises,
  getFinishedWorkouts,
  getMuscleOverrideResolver,
  getSetsForWorkouts,
  saveBodyMetric,
  saveSettings,
  toDayKey,
} from '../db/database';
import { MUSCLE_LABELS, type AppSettings, type BodyMetric, type TrackingMode } from '../types/workout';
import { DEFAULT_BODYWEIGHT_KG, formatChrono, formatDistance, formatDuration, formatKg } from '../utils/metrics';
import { CYCLE_PHASE_LABELS, CYCLE_PHASES, cycleStatus, weeklyStats, type CyclePhase, type TrainingCycle } from '../utils/cycle';
import { formatChange, weeklyTraining } from '../utils/weekly';
import { formatPace, formatRouteDistance, runSummaries } from '../utils/geo';
import {
  computePersonalRecords,
  dayIndex,
  exerciseProgression,
  mostFrequentDistance,
  recordLabel,
  rollingAverage,
  summarizeProgression,
  weightGap,
  type ProgressPoint,
  type RecordKind,
} from '../utils/progression';
import { ProgressChart } from '../components/ProgressChart';
import { Stepper, useTwoStepConfirm } from '../components/SetLoggerRow';
import { Disclosure } from '../components/Disclosure';
import { BMI_CATEGORY_LABELS, BMI_GAUGE, BMI_THRESHOLDS, bmiCategory, bmiGaugePosition, computeBmi, formatBmi } from '../utils/bmi';
import { BODY_FAT_BAND_LABELS, BODY_FAT_BANDS, BODY_FAT_METHOD_LABELS, estimateComposition, formatPct } from '../utils/bodyComposition';

/** Acier pour les courbes (V5 : remplace l'ancien bleu système), vert réservé à l'objectif. */
const COLORS = { steel: '#8E9BAE', green: '#34C759', grey: '#636366' } as const;

const shortDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const shortDateUtc = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const formatDay = (day: number) => shortDateUtc.format(day * 86_400_000);
const formatDayKey = (key: string) => formatDay(dayIndex(key));

const RANGES = [
  { days: 30, label: '30 j' },
  { days: 90, label: '90 j' },
  { days: 0, label: 'Tout' },
] as const;

type Metric = 'oneRepMax' | 'maxWeight' | 'tonnage' | 'bestReps' | 'bestDuration' | 'bestTime';

const kg1 = (v: number) => `${formatKg(Math.round(v * 10) / 10)} kg`;

const METRICS: Record<Metric, { label: string; format: (v: number) => string }> = {
  oneRepMax: { label: '1RM est.', format: kg1 },
  maxWeight: { label: 'Charge', format: (v) => `${formatKg(v)} kg` },
  tonnage: { label: 'Volume total', format: (v) => `${formatKg(Math.round(v))} kg` },
  bestReps: { label: 'Reps', format: (v) => `${v} reps` },
  bestDuration: { label: 'Durée', format: (v) => formatDuration(v) },
  bestTime: { label: 'Chrono', format: (v) => formatChrono(v) },
};

function metricsFor(mode: TrackingMode, tracksDistance: boolean): readonly Metric[] {
  switch (mode) {
    case 'weighted':
      return ['oneRepMax', 'maxWeight', 'tonnage'];
    case 'bodyweight':
      return ['oneRepMax', 'bestReps', 'tonnage'];
    case 'timed':
      return tracksDistance ? ['bestTime'] : ['bestDuration'];
  }
}

function formatRecord(kind: RecordKind, value: number): string {
  switch (kind) {
    case 'oneRepMax':
      return kg1(value);
    case 'maxWeight':
    case 'setVolume':
      return `${formatKg(value)} kg`;
    case 'maxReps':
      return `${value} reps`;
    case 'maxDuration':
      return formatDuration(value);
    case 'bestTime':
      return formatChrono(value);
  }
}

// ───────────────────────────── Biométrie ─────────────────────────────

function BodyMetricRow({ metric }: { metric: BodyMetric }) {
  const confirm = useTwoStepConfirm();
  return (
    <li className="list-row list-row--static">
      <span className="list-row-main">
        <span className="list-row-title num">{formatKg(metric.weightKg)} kg</span>
        <span className="list-row-sub num">{formatDayKey(metric.date)}</span>
      </span>
      <button
        type="button"
        className={`icon-btn ${confirm.armed ? 'icon-btn--danger' : 'icon-btn--plain'}`}
        onClick={() => confirm.trigger(() => void deleteBodyMetric(metric.id))}
        aria-label={confirm.armed ? 'Confirmer la suppression' : `Supprimer la mesure du ${formatDayKey(metric.date)}`}
      >
        <Trash2 size={18} />
      </button>
    </li>
  );
}

function BodyweightSection({ targetKg }: { targetKg: number | null }) {
  const metrics = useLiveQuery(getBodyMetrics, []);
  const [draft, setDraft] = useState<number | null>(null);
  const [range, setRange] = useState<number>(90);

  const today = toDayKey(Date.now());
  const todayMetric = metrics?.find((m) => m.date === today);
  const latest = metrics?.[metrics.length - 1];
  const value = draft ?? todayMetric?.weightKg ?? latest?.weightKg ?? 70;
  const gap = weightGap(latest?.weightKg ?? null, targetKg);

  const points = useMemo(() => rollingAverage(metrics ?? []), [metrics]);
  const visible = range > 0 ? points.filter((p) => p.day > dayIndex(today) - range) : points;

  async function save() {
    await saveBodyMetric(today, value);
    setDraft(null);
  }

  return (
    <Disclosure title="Poids de corps" meta={latest ? `${formatKg(latest.weightKg)} kg` : 'Aucune pesée'}>
      <div className="panel">
        <div className="panel-pad bio-head">
          <div>
            <span className="bio-current num">{latest ? `${formatKg(latest.weightKg)} kg` : '—'}</span>
            <span className="muted bio-sub num">
              {latest ? formatDayKey(latest.date) : 'Aucune mesure'}
              {targetKg !== null && ` · objectif ${formatKg(targetKg)} kg`}
            </span>
          </div>
          {gap !== null && (
            <span className={`bio-gap num${gap === 0 ? ' bio-gap--reached' : ''}`}>
              {gap === 0 ? 'Objectif atteint' : `${gap > 0 ? '+' : '−'}${formatKg(Math.abs(gap))} kg`}
            </span>
          )}
        </div>

        <div className="panel-pad bio-entry">
          <Stepper label="Poids du jour" unit="kg · aujourd'hui" value={value} step={0.1} decimals={1} max={400} onChange={setDraft} />
          <button
            type="button"
            className="btn btn-primary btn-block"
            onClick={() => void save()}
            disabled={todayMetric !== undefined && todayMetric.weightKg === value}
          >
            {todayMetric ? 'Mettre à jour' : 'Enregistrer'}
          </button>
        </div>

        <div className="panel-pad bio-chart">
          <div className="segmented" role="group" aria-label="Période">
            {RANGES.map((r) => (
              <button key={r.days} type="button" className="segment" aria-pressed={range === r.days} onClick={() => setRange(r.days)}>
                {r.label}
              </button>
            ))}
          </div>
          <ProgressChart
            ariaLabel="Courbe du poids de corps"
            emptyMessage="Enregistrez votre poids du jour ci-dessus : la courbe démarre dès la première mesure."
            series={[
              { id: 'daily', points: visible.map((p) => ({ x: p.day, y: p.weightKg })), color: COLORS.grey, strokeWidth: 1, showDots: true, opacity: 0.8 },
              { id: 'average', points: visible.map((p) => ({ x: p.day, y: p.average })), color: COLORS.steel, strokeWidth: 2.5 },
            ]}
            interactiveSeriesId="average"
            target={targetKg !== null ? { y: targetKg, color: COLORS.green, label: 'Objectif' } : null}
            formatY={(y) => `${formatKg(Math.round(y * 10) / 10)}`}
            formatX={formatDay}
          />
          <ul className="chart-legend">
            <li>
              <span className="legend-line" style={{ background: COLORS.grey }} />
              Mesures
            </li>
            <li>
              <span className="legend-line legend-line--thick" style={{ background: COLORS.steel }} />
              Moyenne 7 j
            </li>
            {targetKg !== null && (
              <li>
                <span className="legend-line legend-line--dashed" style={{ color: COLORS.green }} />
                Objectif
              </li>
            )}
          </ul>
        </div>

        {metrics && metrics.length > 0 && (
          <ul className="list list--bordered">
            {[...metrics]
              .reverse()
              .slice(0, 5)
              .map((m) => (
                <BodyMetricRow key={m.id} metric={m} />
              ))}
          </ul>
        )}
      </div>
      {targetKg === null && <p className="section-note">Définissez un objectif de poids dans Réglages.</p>}
    </Disclosure>
  );
}

// ───────────────────────────── Performances ─────────────────────────────

function PerformanceSection({ onStartWorkout }: { onStartWorkout: () => void }) {
  const exercises = useLiveQuery(getExercises, []);
  const bodyweightKg = useLiveQuery(getEffectiveBodyweight, []) ?? DEFAULT_BODYWEIGHT_KG;
  const trained = useLiveQuery(async () => {
    const workouts = await getFinishedWorkouts();
    const sets = await getSetsForWorkouts(workouts.map((w) => w.id));
    const lastUse = new Map<string, number>();
    for (const s of sets) {
      if (s.completed) lastUse.set(s.exerciseId, Math.max(lastUse.get(s.exerciseId) ?? 0, s.completedAt ?? 0));
    }
    return lastUse;
  }, []);

  const options = useMemo(
    () => (exercises ?? []).filter((e) => trained?.has(e.id)).sort((a, b) => a.name.localeCompare(b.name, 'fr')),
    [exercises, trained],
  );
  const mostRecentId = useMemo(() => {
    let best: string | null = null;
    let time = -1;
    for (const [id, t] of trained ?? []) {
      if (t > time) {
        time = t;
        best = id;
      }
    }
    return best;
  }, [trained]);

  const [exerciseId, setExerciseId] = useState<string | null>(null);
  const selectedId = exerciseId ?? mostRecentId;
  const exercise = options.find((e) => e.id === selectedId);
  const mode: TrackingMode = exercise?.trackingMode ?? 'weighted';
  const tracksDistance = exercise?.tracksDistance ?? false;

  const sessions = useLiveQuery(async () => (selectedId ? getExerciseHistory(selectedId) : []), [selectedId]);
  const allSets = useMemo(() => (sessions ?? []).flatMap((s) => s.sets), [sessions]);
  const referenceDistance = useMemo(() => (tracksDistance ? mostFrequentDistance(allSets) : null), [tracksDistance, allSets]);
  const points: ProgressPoint[] = useMemo(
    () => exerciseProgression(sessions ?? [], { mode, bodyweightKg, referenceDistance }),
    [sessions, mode, bodyweightKg, referenceDistance],
  );
  const summary = summarizeProgression(points);
  const records = useMemo(() => computePersonalRecords(allSets, mode, bodyweightKg), [allSets, mode, bodyweightKg]);

  const metrics = metricsFor(mode, tracksDistance);
  const [metric, setMetric] = useState<Metric>('oneRepMax');
  useEffect(() => {
    if (!metrics.includes(metric)) setMetric(metrics[0] ?? 'oneRepMax');
  }, [metrics, metric]);
  const activeMetric = metrics.includes(metric) ? metric : (metrics[0] ?? 'oneRepMax');

  if (options.length === 0) {
    return (
      <Disclosure title="Performances" meta="Aucune donnée">
        <div className="panel empty">
          <p className="empty-title">Aucune performance enregistrée</p>
          <p className="muted">1RM estimé, records et courbes apparaissent après votre première séance terminée.</p>
          <button type="button" className="btn btn-primary btn-block" onClick={onStartWorkout}>
            Démarrer une séance
          </button>
        </div>
      </Disclosure>
    );
  }

  const tonnageKpi = { label: 'Volume total', value: `${formatKg(Math.round(summary.totalTonnage))} kg` };
  const kpis =
    mode === 'weighted'
      ? [{ label: '1RM est. max', value: kg1(summary.bestOneRepMax) }, { label: 'Charge max', value: `${formatKg(summary.maxWeight)} kg` }, tonnageKpi]
      : mode === 'bodyweight'
        ? [{ label: '1RM est. (PDC)', value: kg1(summary.bestOneRepMax) }, { label: 'Reps max', value: String(summary.bestReps) }, tonnageKpi]
        : [
            tracksDistance
              ? {
                  label: referenceDistance ? `Chrono ${formatDistance(referenceDistance)}` : 'Meilleur chrono',
                  value: summary.bestTime !== null ? formatChrono(summary.bestTime) : '—',
                }
              : { label: 'Durée max', value: formatDuration(summary.bestDuration) },
            { label: 'Séances', value: String(summary.sessions) },
            { label: 'Volume total', value: '—' },
          ];

  const chartPoints = points
    .map((p) => ({ x: p.date, y: p[activeMetric] }))
    .filter((p): p is { x: number; y: number } => typeof p.y === 'number' && p.y > 0);

  return (
    <Disclosure title="Performances" meta={options.length ? `${options.length} exercice${options.length > 1 ? 's' : ''}` : 'Aucune donnée'}>
      <select className="select" value={selectedId ?? ''} onChange={(e) => setExerciseId(e.target.value)} aria-label="Exercice">
        {options.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name}
          </option>
        ))}
      </select>

      <div className="panel kpis">
        {kpis.map((k) => (
          <div key={k.label} className="kpi">
            <span className="kpi-value num">{k.value}</span>
            <span className="kpi-label">{k.label}</span>
          </div>
        ))}
      </div>

      <div className="panel panel-pad bio-chart">
        {metrics.length > 1 && (
          <div className="segmented" role="group" aria-label="Indicateur">
            {metrics.map((m) => (
              <button key={m} type="button" className="segment" aria-pressed={activeMetric === m} onClick={() => setMetric(m)}>
                {METRICS[m].label}
              </button>
            ))}
          </div>
        )}
        <ProgressChart
          ariaLabel={`Progression ${METRICS[activeMetric].label}`}
          series={[{ id: activeMetric, points: chartPoints, color: COLORS.steel, strokeWidth: 2.5, showDots: true }]}
          formatY={METRICS[activeMetric].format}
          formatX={(x) => shortDate.format(x)}
        />
        {activeMetric === 'bestTime' && <p className="section-note">Plus bas = plus rapide.</p>}
        {mode === 'bodyweight' && <p className="section-note">Charge effective = poids de corps à la validation + lest.</p>}
      </div>

      {records.length > 0 && (
        <ul className="panel list">
          {records.map((r) => (
            <li key={`${r.kind}-${r.distanceMeters ?? ''}`} className="list-row list-row--static">
              <span className="pr-badge">PR</span>
              <span className="list-row-main">
                <span className="list-row-title">
                  {recordLabel(r.kind, mode)}
                  {r.distanceMeters ? ` · ${formatDistance(r.distanceMeters)}` : ''}
                </span>
                <span className="list-row-sub num">{r.achievedAt ? shortDate.format(r.achievedAt) : '—'}</span>
              </span>
              <span className="list-row-value num">{formatRecord(r.kind, r.value)}</span>
            </li>
          ))}
        </ul>
      )}
    </Disclosure>
  );
}

// ───────────────────────────── Cycle d'entraînement (V8) ─────────────────────────────

const CYCLE_WEEKS = [4, 6, 8, 12] as const;

function CycleSection({ settings }: { settings: AppSettings }) {
  const cycle = settings.cycle;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<TrainingCycle>(() => cycle ?? { startDate: toDayKey(Date.now()), weeks: 6, phase: 'force' });
  // Bilan de la semaine (V8.3) : séances, séries, progression des charges, muscle à travailler.
  const stats = useLiveQuery(async () => {
    const [workouts, exercises, bodyweightKg] = await Promise.all([getFinishedWorkouts(), getExercises(), getEffectiveBodyweight()]);
    const sets = await getSetsForWorkouts(workouts.map((w) => w.id));
    const now = Date.now();
    return {
      sessions: weeklyStats(workouts.map((w) => ({ startedAt: w.startedAt, volumeKg: 0 })), now).sessions,
      ...weeklyTraining(sets, new Map(exercises.map((e) => [e.id, e])), bodyweightKg, now, await getMuscleOverrideResolver(sets)),
    };
  }, []);

  const status = cycle ? cycleStatus(cycle, Date.now()) : null;
  const save = async (next: TrainingCycle | null) => {
    await saveSettings({ ...settings, cycle: next });
    setEditing(false);
  };

  return (
    <Disclosure
      title="Cycle d'entraînement"
      meta={status && !status.upcoming && !status.finished ? `Semaine ${status.week}/${status.weeks}` : undefined}
      defaultOpen
    >
      <div className="panel panel-pad cycle-banner">
        {status ? (
          <p className="cycle-title num">
            {status.upcoming
              ? `Débute le ${formatDayKey(cycle?.startDate ?? '')}`
              : status.finished
                ? `Cycle terminé · ${status.weeks} semaines`
                : `Semaine ${status.week}/${status.weeks}`}
            <span className="cycle-phase"> — {CYCLE_PHASE_LABELS[status.phase]}</span>
          </p>
        ) : (
          <p className="cycle-title">Aucun cycle défini</p>
        )}
        {stats && (
          <>
            <div className="kpis kpis--flat kpis--quad">
              <div className="kpi">
                <span className="kpi-value num">{stats.sessions}</span>
                <span className="kpi-label">Séance{stats.sessions > 1 ? 's' : ''} cette semaine</span>
              </div>
              <div className="kpi">
                <span className="kpi-value num">
                  {stats.sets}
                  {stats.setsChangePct !== null && <span className="kpi-delta"> {formatChange(stats.setsChangePct)}</span>}
                </span>
                <span className="kpi-label">Séries vs semaine passée</span>
              </div>
              <div className="kpi">
                <span className="kpi-value num">{formatChange(stats.loadChangePct)}</span>
                <span className="kpi-label">Charges (1RM est.)</span>
              </div>
              <div className="kpi">
                <span className="kpi-value">{stats.lagging ? MUSCLE_LABELS[stats.lagging.muscle] : '—'}</span>
                <span className="kpi-label num">
                  À travailler{stats.lagging ? ` · ${stats.lagging.sets.toLocaleString('fr-FR')} série${stats.lagging.sets > 1 ? 's' : ''}` : ''}
                </span>
              </div>
            </div>
            <p className="section-note">
              Charges : meilleur 1RM estimé de chaque exercice cette semaine, comparé à ses 4 semaines précédentes (médiane
              {stats.loadExercises > 0 ? ` sur ${stats.loadExercises} exercice${stats.loadExercises > 1 ? 's' : ''}` : ''}).
            </p>
          </>
        )}
        {editing ? (
          <div className="cycle-editor">
            <div className="segmented" role="group" aria-label="Phase du cycle">
              {CYCLE_PHASES.map((ph: CyclePhase) => (
                <button key={ph} type="button" className="segment" aria-pressed={draft.phase === ph} onClick={() => setDraft({ ...draft, phase: ph })}>
                  {CYCLE_PHASE_LABELS[ph]}
                </button>
              ))}
            </div>
            <div className="segmented" role="group" aria-label="Durée du cycle">
              {CYCLE_WEEKS.map((w) => (
                <button key={w} type="button" className="segment num" aria-pressed={draft.weeks === w} onClick={() => setDraft({ ...draft, weeks: w })}>
                  {w} sem.
                </button>
              ))}
            </div>
            <label className="section">
              <span className="section-note">Premier jour</span>
              <input
                className="text-input num"
                type="date"
                value={draft.startDate}
                onChange={(e) => e.target.value && setDraft({ ...draft, startDate: e.target.value })}
              />
            </label>
            <div className="button-row">
              <button type="button" className="btn btn-ghost" onClick={() => (cycle ? void save(null) : setEditing(false))}>
                {cycle ? 'Retirer le cycle' : 'Annuler'}
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void save(draft)}>
                Enregistrer
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="btn btn-ghost btn-block"
            onClick={() => {
              setDraft(cycle ?? { startDate: toDayKey(Date.now()), weeks: 6, phase: 'force' });
              setEditing(true);
            }}
          >
            {cycle ? 'Modifier le cycle' : 'Définir un cycle'}
          </button>
        )}
      </div>
    </Disclosure>
  );
}

// ───────────────────────────── Records Chronos & Sprints (V8) ─────────────────────────────

const RUN_EXERCISE_ID = 'seed-run';

function SprintRecordsSection() {
  const data = useLiveQuery(async () => {
    const [workouts, exercises] = await Promise.all([getFinishedWorkouts(), getExercises()]);
    const sets = (await getSetsForWorkouts(workouts.map((w) => w.id))).filter((x) => x.completed);
    const startedAt = new Map(workouts.map((w) => [w.id, w.startedAt]));
    const rows = exercises
      .filter((e) => e.trackingMode === 'timed')
      .map((e) => ({ exercise: e, records: computePersonalRecords(sets.filter((x) => x.exerciseId === e.id), 'timed') }))
      .filter((r) => r.records.length > 0)
      .sort((a, b) => a.exercise.name.localeCompare(b.exercise.name, 'fr'));
    const runs = runSummaries(
      sets
        .filter((x) => x.exerciseId === RUN_EXERCISE_ID)
        .map((x) => ({ date: startedAt.get(x.workoutId) ?? x.completedAt ?? 0, distanceMeters: x.distanceMeters, durationSec: x.durationSec })),
    );
    return { rows, runs };
  }, []);

  if (!data) return null;
  const { rows, runs } = data;
  const bestPace = runs.length ? Math.min(...runs.map((r) => r.paceSecPerKm)) : null;
  const longest = runs.length ? Math.max(...runs.map((r) => r.distanceMeters)) : null;
  const recordCount = rows.reduce((n, r) => n + r.records.length, 0);

  return (
    <Disclosure
      title="Records Chronos & Sprints"
      meta={recordCount ? `${recordCount} record${recordCount > 1 ? 's' : ''}` : runs.length ? `${runs.length} course${runs.length > 1 ? 's' : ''}` : 'Aucun chrono'}
    >
      {rows.length === 0 && runs.length === 0 ? (
        <div className="panel empty">
          <p className="empty-title">Aucun chrono enregistré</p>
          <p className="muted">Sprints, corde à sauter, gainage et courses GPS apparaissent ici avec leurs meilleurs temps.</p>
        </div>
      ) : (
        <>
          {runs.length > 0 && (
            <>
              <div className="panel kpis">
                <div className="kpi">
                  <span className="kpi-value num">{bestPace !== null ? formatPace(bestPace) : '—'}</span>
                  <span className="kpi-label">Meilleure allure /km</span>
                </div>
                <div className="kpi">
                  <span className="kpi-value num">{longest !== null ? formatRouteDistance(longest) : '—'}</span>
                  <span className="kpi-label">Plus longue course</span>
                </div>
                <div className="kpi">
                  <span className="kpi-value num">{runs.length}</span>
                  <span className="kpi-label">Course{runs.length > 1 ? 's' : ''}</span>
                </div>
              </div>
              <div className="panel panel-pad bio-chart">
                <ProgressChart
                  ariaLabel="Tendance de la vitesse moyenne des courses"
                  series={[
                    {
                      id: 'speed',
                      points: runs.map((r) => ({ x: r.date, y: Math.round(r.speedKmh * 10) / 10 })),
                      color: COLORS.steel,
                      strokeWidth: 2.5,
                      showDots: true,
                    },
                  ]}
                  formatY={(v) => `${v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km/h`}
                  formatX={(x) => shortDate.format(x)}
                  emptyMessage="Une course GPS suffit pour démarrer la courbe."
                />
                <p className="section-note">Vitesse moyenne par course (plus haut = plus rapide).</p>
              </div>
            </>
          )}
          {rows.length > 0 && (
            <ul className="panel list">
              {rows.flatMap(({ exercise, records }) =>
                records.map((r) => (
                  <li key={`${exercise.id}-${r.kind}-${r.distanceMeters ?? ''}`} className="list-row list-row--static">
                    <span className="pr-badge">PR</span>
                    <span className="list-row-main">
                      <span className="list-row-title">
                        {exercise.name}
                        {r.distanceMeters ? ` · ${formatDistance(r.distanceMeters)}` : ''}
                      </span>
                      <span className="list-row-sub num">
                        {recordLabel(r.kind, 'timed')} · {r.achievedAt ? shortDate.format(r.achievedAt) : '—'}
                      </span>
                    </span>
                    <span className="list-row-value num">{formatRecord(r.kind, r.value)}</span>
                  </li>
                )),
              )}
            </ul>
          )}
        </>
      )}
    </Disclosure>
  );
}


// ───────────────────────────── Biométrie · Poids & Composition corporelle (V11, V11.1) ─────────────────────────────

const signedKg = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${formatKg(Math.abs(Math.round(v * 10) / 10))} kg`;

/** Jauge IMC compacte : zones OMS, repère de l'IMC actuel, trait de l'IMC cible. */
function BmiGauge({ bmi, target }: { bmi: number; target: number | null }) {
  const span = BMI_GAUGE.max - BMI_GAUGE.min;
  const zones = [
    { key: 'underweight', from: BMI_GAUGE.min, to: BMI_THRESHOLDS.normal },
    { key: 'normal', from: BMI_THRESHOLDS.normal, to: BMI_THRESHOLDS.overweight },
    { key: 'overweight', from: BMI_THRESHOLDS.overweight, to: BMI_THRESHOLDS.obese },
    { key: 'obese', from: BMI_THRESHOLDS.obese, to: BMI_GAUGE.max },
  ] as const;
  const label = `IMC ${formatBmi(bmi)}, ${BMI_CATEGORY_LABELS[bmiCategory(bmi)].toLowerCase()}${target !== null ? ` ; cible ${formatBmi(target)}` : ''}`;
  return (
    <div className="bmi-gauge" role="img" aria-label={label}>
      <div className="bmi-track">
        {zones.map((z) => (
          <span key={z.key} className={`bmi-zone bmi-zone--${z.key}`} style={{ width: `${((z.to - z.from) / span) * 100}%` }} />
        ))}
        {target !== null && <span className="bmi-target" style={{ left: `${bmiGaugePosition(target) * 100}%` }} />}
        <span className="bmi-marker" style={{ left: `${bmiGaugePosition(bmi) * 100}%` }} />
      </div>
      <div className="bmi-scale num" aria-hidden="true">
        {[BMI_THRESHOLDS.normal, BMI_THRESHOLDS.overweight, BMI_THRESHOLDS.obese].map((t) => (
          <span key={t} style={{ left: `${bmiGaugePosition(t) * 100}%` }}>
            {String(t).replace('.', ',')}
          </span>
        ))}
      </div>
    </div>
  );
}

function BiometricsSection({ settings }: { settings: AppSettings }) {
  const metrics = useLiveQuery(getBodyMetrics, []);
  const [entryOpen, setEntryOpen] = useState(false);
  const [draft, setDraft] = useState<number | null>(null);
  const [withWaist, setWithWaist] = useState(false);
  const [waistDraft, setWaistDraft] = useState<number | null>(null);
  const [mode, setMode] = useState<'weight' | 'fat' | 'bmi'>('weight');

  const today = toDayKey(Date.now());
  const latest = metrics?.[metrics.length - 1];
  const todayMetric = metrics?.find((m) => m.date === today);
  const currentKg = latest?.weightKg ?? settings.defaultBodyweightKg;
  const targetKg = settings.targetWeightKg;
  const heightCm = settings.heightCm;
  const gap = targetKg !== null ? Math.round((currentKg - targetKg) * 10) / 10 : null;
  const bmi = computeBmi(currentKg, heightCm);
  const targetBmi = computeBmi(targetKg, heightCm);

  // Tour de taille le plus récent : celui de la dernière pesée qui en porte un, sinon les réglages.
  const latestWaist = [...(metrics ?? [])].reverse().find((m) => m.waistCm)?.waistCm ?? settings.waistCm;
  const profile = { sex: settings.sex, ageYears: settings.ageYears, heightCm, waistCm: latestWaist, neckCm: settings.neckCm, hipCm: settings.hipCm };
  const composition = estimateComposition(currentKg, profile);
  const waistByDay = useMemo(() => new Map((metrics ?? []).filter((m) => m.waistCm).map((m) => [m.date, m.waistCm ?? null])), [metrics]);
  const points = useMemo(() => rollingAverage(metrics ?? []), [metrics]);

  const available = { weight: true, fat: composition !== null, bmi: bmi !== null };
  const chartMode = available[mode] ? mode : 'weight';
  const yFor = (kg: number, date: string) => {
    if (chartMode === 'bmi') return computeBmi(kg, heightCm) ?? 0;
    if (chartMode === 'fat') return estimateComposition(kg, { ...profile, waistCm: waistByDay.get(date) ?? settings.waistCm })?.bodyFatPct ?? 0;
    return kg;
  };
  const value = draft ?? todayMetric?.weightKg ?? currentKg;
  const waistValue = waistDraft ?? todayMetric?.waistCm ?? latestWaist ?? 85;
  const missing = [!settings.sex && 'sexe', !heightCm && 'taille', !settings.ageYears && !(latestWaist && settings.neckCm) && 'âge'].filter(Boolean).join(', ');

  async function saveWeight() {
    const waist = withWaist ? waistValue : undefined;
    await saveBodyMetric(today, value, todayMetric?.note ?? '', waist);
    // Le tour de taille du jour devient la mensuration de référence (méthode US Navy).
    if (waist !== undefined) await saveSettings({ ...settings, waistCm: waist });
    setDraft(null);
    setWaistDraft(null);
    setEntryOpen(false);
  }

  const bands = settings.sex ? BODY_FAT_BANDS[settings.sex] : null;

  return (
    <Disclosure
      title="Biométrie · Poids & Composition corporelle"
      className="disclosure--wrap"
      meta={composition ? `${formatPct(composition.bodyFatPct)} % MG` : bmi !== null ? `IMC ${formatBmi(bmi)}` : `${formatKg(currentKg)} kg`}
    >
      <div className="panel">
        <div className="kpis">
          <div className="kpi">
            <span className="kpi-value num">{formatKg(currentKg)} kg</span>
            <span className="kpi-label">{latest ? 'Poids actuel' : 'Poids par défaut'}</span>
          </div>
          <div className="kpi">
            <span className="kpi-value num">{targetKg !== null ? `${formatKg(targetKg)} kg` : '—'}</span>
            <span className="kpi-label">Poids cible</span>
          </div>
          <div className="kpi">
            <span className={`kpi-value num${gap === 0 ? ' bio-gap--reached' : ''}`}>{gap === null ? '—' : gap === 0 ? 'Atteint' : signedKg(gap)}</span>
            <span className="kpi-label">Écart restant</span>
          </div>
        </div>
        <div className="panel-pad list--bordered bmi-entry">
          {entryOpen ? (
            <>
              <Stepper label="Pesée du jour" unit="kg · aujourd'hui" value={value} step={0.1} decimals={1} max={400} onChange={setDraft} />
              <button type="button" role="switch" aria-checked={withWaist} className="list-row bmi-waist-toggle" onClick={() => setWithWaist(!withWaist)}>
                <span className="list-row-main">
                  <span className="list-row-title">Ajouter le tour de taille</span>
                  <span className="list-row-sub">Facultatif · affine l'estimation US Navy</span>
                </span>
                <span className="switch" aria-hidden="true" />
              </button>
              {withWaist && <Stepper label="Tour de taille" unit="cm · tour de taille" value={waistValue} step={0.5} decimals={1} max={200} onChange={setWaistDraft} />}
              <div className="button-row">
                <button type="button" className="btn btn-ghost" onClick={() => setEntryOpen(false)}>
                  Annuler
                </button>
                <button type="button" className="btn btn-primary" onClick={() => void saveWeight()}>
                  Enregistrer
                </button>
              </div>
            </>
          ) : (
            <button type="button" className="btn btn-glass btn-block" onClick={() => setEntryOpen(true)}>
              + Pesée
            </button>
          )}
        </div>
      </div>

      <div className="panel panel-pad bmi-card">
        {bmi === null ? (
          <p className="muted">Indiquez votre taille dans Réglages → Entraînement & Données pour calculer l'IMC actuel et cible.</p>
        ) : (
          <>
            <div className="bmi-values">
              <div>
                <span className="bmi-value num">{formatBmi(bmi)}</span>
                <span className="kpi-label">IMC actuel · {BMI_CATEGORY_LABELS[bmiCategory(bmi)]}</span>
              </div>
              <div>
                <span className="bmi-value bmi-value--target num">{targetBmi !== null ? formatBmi(targetBmi) : '—'}</span>
                <span className="kpi-label">{targetBmi !== null ? `IMC cible · ${BMI_CATEGORY_LABELS[bmiCategory(targetBmi)]}` : 'IMC cible · objectif non défini'}</span>
              </div>
            </div>
            <BmiGauge bmi={bmi} target={targetBmi} />
          </>
        )}
      </div>

      <div className="panel panel-pad bmi-card">
        {composition && settings.sex && bands ? (
          <>
            <div className="bmi-values bmi-values--three">
              <div>
                <span className="bmi-value num">{formatPct(composition.bodyFatPct)} %</span>
                <span className="kpi-label">Masse grasse · {BODY_FAT_BAND_LABELS[composition.band]}</span>
              </div>
              <div>
                <span className="bmi-value bmi-value--small num">{formatKg(composition.fatMassKg)} kg</span>
                <span className="kpi-label">Masse grasse</span>
              </div>
              <div>
                <span className="bmi-value bmi-value--small num">{formatKg(composition.leanMassKg)} kg</span>
                <span className="kpi-label">Masse maigre</span>
              </div>
            </div>
            <ul className="fat-bands num" aria-label={`Plages de référence ${settings.sex === 'male' ? 'homme' : 'femme'}`}>
              {(['athlete', 'fitness', 'average', 'obese'] as const).map((band, i, list) => {
                const next = list[i + 1];
                const range = next ? `${bands[band]}–${bands[next] - 1} %` : `≥ ${bands[band]} %`;
                return (
                  <li key={band} aria-current={composition.band === band ? 'true' : undefined}>
                    <span>{BODY_FAT_BAND_LABELS[band]}</span>
                    <span>{range}</span>
                  </li>
                );
              })}
            </ul>
            <p className="section-note">
              Estimation par la {BODY_FAT_METHOD_LABELS[composition.method]}, plages {settings.sex === 'male' ? 'homme' : 'femme'} de l'ACE. Ce n'est pas une mesure : une pesée par impédancemétrie ou DEXA reste plus précise.
            </p>
          </>
        ) : (
          <p className="muted">Composition corporelle : indiquez {missing || 'votre profil'} dans Réglages → Entraînement & Données (mensurations facultatives pour la méthode US Navy).</p>
        )}
      </div>

      <div className="panel panel-pad bio-chart">
        {(available.fat || available.bmi) && (
          <div className="segmented" role="group" aria-label="Courbe affichée">
            {(
              [
                ['weight', 'Poids'],
                ['fat', 'Masse grasse'],
                ['bmi', 'IMC'],
              ] as const
            )
              .filter(([key]) => available[key])
              .map(([key, label]) => (
                <button key={key} type="button" className="segment" aria-pressed={chartMode === key} onClick={() => setMode(key)}>
                  {label}
                </button>
              ))}
          </div>
        )}
        <ProgressChart
          ariaLabel={chartMode === 'bmi' ? "Courbe de l'IMC" : chartMode === 'fat' ? 'Courbe de la masse grasse estimée' : 'Courbe du poids de corps'}
          emptyMessage="Ajoutez une pesée avec « + Pesée » : la courbe démarre dès la première mesure."
          series={[
            { id: 'daily', points: points.map((p) => ({ x: p.day, y: yFor(p.weightKg, p.date) })), color: COLORS.grey, strokeWidth: 1, showDots: true, opacity: 0.8 },
            { id: 'average', points: points.map((p) => ({ x: p.day, y: yFor(p.average, p.date) })), color: COLORS.steel, strokeWidth: 2.5 },
          ]}
          interactiveSeriesId="average"
          target={
            chartMode === 'bmi'
              ? targetBmi !== null
                ? { y: targetBmi, color: COLORS.green, label: 'IMC cible' }
                : null
              : chartMode === 'weight' && targetKg !== null
                ? { y: targetKg, color: COLORS.green, label: 'Objectif' }
                : null
          }
          formatY={(y) => (chartMode === 'bmi' ? formatBmi(y) : chartMode === 'fat' ? `${formatPct(y)} %` : formatKg(Math.round(y * 10) / 10))}
          formatX={formatDay}
        />
      </div>
    </Disclosure>
  );
}

export function ProgressionView({ settings, onStartWorkout }: { settings: AppSettings; onStartWorkout: () => void }) {
  return (
    <section className="view">
      <header className="view-header">
        <h1 className="title">Progression</h1>
      </header>
      {/* V10.2 : pilules repliables ; le cycle reste ouvert, le reste se déplie au besoin. */}
      <div className="disclosure-stack">
        <CycleSection settings={settings} />
        <BodyweightSection targetKg={settings.targetWeightKg} />
        <PerformanceSection onStartWorkout={onStartWorkout} />
        <SprintRecordsSection />
        <BiometricsSection settings={settings} />
      </div>
    </section>
  );
}
