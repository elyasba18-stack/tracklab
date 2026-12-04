import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Plus, Search, X } from 'lucide-react';
import { addSet, getEffectiveSets, getExerciseReferences, getExercises, getLastPerformance, startWorkout, type ExerciseReference } from '../db/database';
import { mapMuscleInfo, MUSCLE_HEAD_LABELS, MUSCLE_HINTS, MUSCLE_LABELS, MUSCLE_PARENTS, parentOf, type AppSettings, type Exercise, type MapMuscle, type MuscleGroup, type MuscleParent } from '../types/workout';
import { FATIGUE_STATUS_LABELS, fatigueColor, type MuscleFatigueMap } from '../utils/muscleFatigue';
import { MUSCLE_ROLE_LABELS, musclesWithRole, orderedMuscles, rolesOf, type MuscleRole } from '../utils/muscleRoles';
import { defaultSetValues, formatChrono, formatDistance, formatDuration, formatKg, formatSetSummary } from '../utils/metrics';
import { Disclosure } from '../components/Disclosure';
import { BiometricsCard } from '../components/BiometricsCard';
import { openExerciseProgress } from '../utils/navigation';
import { LineChart } from 'lucide-react';
import { BALANCE_WINDOW_DAYS, detectImbalances } from '../utils/balance';
import { mapMuscleOf, muscleDisplayLabel } from '../types/workout';
import { FatigueLegend, MuscleList, MuscleMapSVG, useMuscleFatigue } from '../components/MuscleMapSVG';

const shortDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/**
 * « Dernière : 70 kg × 10 » (série la plus lourde de la dernière séance). Au poids du corps
 * (V10.2) : « Poids du corps × 10 », ou « +10 kg × 6 » si lesté, jamais « 0 kg ».
 */
export function lastLoadText(ref: ExerciseReference | undefined, exercise: Exercise): string | null {
  const last = ref?.last;
  if (!last) return null;
  if (exercise.trackingMode === 'bodyweight' || (exercise.trackingMode === 'weighted' && last.weightKg <= 0)) {
    const added = exercise.trackingMode === 'bodyweight' ? (last.addedWeightKg ?? 0) : 0;
    return `${added > 0 ? `+${formatKg(added)} kg` : 'Poids du corps'} × ${last.reps}`;
  }
  return formatSetSummary(last, exercise.trackingMode);
}

/** « PR : 75 kg » selon la modalité (charge, lest, reps, chrono, durée). */
export function recordText(ref: ExerciseReference | undefined, exercise: Exercise): string | null {
  const r = ref?.record;
  if (!r) return null;
  switch (r.kind) {
    case 'maxWeight':
      return exercise.trackingMode === 'bodyweight' ? `+${formatKg(r.value)} kg` : `${formatKg(r.value)} kg`;
    case 'oneRepMax':
      return `${formatKg(Math.round(r.value * 10) / 10)} kg (max estimé)`;
    case 'maxReps':
      return `${r.value} réps`;
    case 'bestTime':
      return `${formatChrono(r.value)}${r.distanceMeters ? ` sur ${formatDistance(r.distanceMeters)}` : ''}`;
    case 'maxDuration':
      return formatDuration(r.value);
    default:
      return null;
  }
}

function ExerciseRefRow({ exercise, reference, role }: { exercise: Exercise; reference: ExerciseReference | undefined; role?: MuscleRole }) {
  const last = lastLoadText(reference, exercise);
  const record = recordText(reference, exercise);
  return (
    <li className="list-row list-row--static ref-row">
      <span className="list-row-main">
        <span className="list-row-title">{exercise.name}</span>
        <span className="list-row-sub num">
          {role ? `${MUSCLE_ROLE_LABELS[role]} · ` : ''}
          {last ? `Dernière : ${last}${reference?.last ? ` (${shortDate.format(reference.last.at)})` : ''}` : 'Aucune donnée'}
        </span>
      </span>
      {record && <span className="ref-pr num">Record : {record}</span>}
      {reference && (
        <button type="button" className="icon-btn icon-btn--plain" onClick={() => openExerciseProgress(exercise.id)} aria-label={`Courbe de progression : ${exercise.name}`}>
          <LineChart size={18} />
        </button>
      )}
    </li>
  );
}

/** Exercices qui ciblent un faisceau : en principal (badge), puis en secondaire ; par nom. */
export function exercisesForHead(exercises: readonly Exercise[], muscle: MuscleGroup): { exercise: Exercise; role: 'primary' | 'secondary' }[] {
  const pick = (role: 'primary' | 'secondary') =>
    exercises
      .filter((e) => rolesOf(e)[muscle] === role)
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
      .map((exercise) => ({ exercise, role }));
  return [...pick('primary'), ...pick('secondary')];
}

const formatSets = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} série${n > 1 ? 's' : ''} effective${n > 1 ? 's' : ''}`;

/**
 * Panneau du muscle touché sur le schéma (V12, V12.0.1) : muscle à plusieurs faisceaux
 * (Épaules, Pectoraux, Trapèzes, Triceps, Abdominaux) → chaque faisceau avec sa fatigue, ses
 * séries effectives sur 7 jours et ses exercices ciblés ; muscle simple (Biceps, Quadriceps…)
 * → directement sa fiche. Exercices ajoutables à la séance en un toucher.
 */
function MuscleGroupPanel({
  target,
  fatigue,
  effectiveSets,
  exercises,
  references,
  onClose,
  onOpenWorkout,
}: {
  target: MapMuscle;
  fatigue: MuscleFatigueMap | undefined;
  effectiveSets: Record<MuscleGroup, number> | undefined;
  exercises: readonly Exercise[];
  references: Map<string, ExerciseReference> | undefined;
  onClose: () => void;
  onOpenWorkout?: (() => void) | undefined;
}) {
  const group = mapMuscleInfo(target);
  const single = group.muscles.length === 1;
  const [added, setAdded] = useState<string | null>(null);

  async function addToWorkout(exercise: Exercise) {
    // Séance en cours, sinon nouvelle séance ; série reprise de la dernière fois (à valider).
    const workout = await startWorkout();
    const last = await getLastPerformance(exercise.id, workout.id);
    await addSet(workout.id, exercise.id, last[0] ?? defaultSetValues(exercise.trackingMode, exercise.tracksDistance));
    setAdded(exercise.id);
  }

  return (
    <article className="panel muscle-card" aria-live="polite">
      <header className="muscle-card-head">
        <div className="muscle-card-title">
          <span className="eyebrow">{single ? 'Récupération · volume sur 7 jours' : `${group.muscles.length} faisceaux · volume sur 7 jours`}</span>
          <h2 className="exercise-name">{group.label}</h2>
        </div>
        <button type="button" className="icon-btn icon-btn--plain" onClick={onClose} aria-label="Fermer la fiche">
          <X size={22} />
        </button>
      </header>
      {added && (
        <div className="muscle-added" role="status">
          <Check size={18} aria-hidden="true" />
          <span>Ajouté à la séance</span>
          {onOpenWorkout && (
            <button type="button" className="btn btn-ghost btn-compact" onClick={onOpenWorkout}>
              Voir la séance
            </button>
          )}
        </div>
      )}
      <ul className="head-list">
        {group.muscles.map((m) => {
          const entry = fatigue?.[m];
          const percent = entry?.percent ?? 0;
          const targeted = exercisesForHead(exercises, m);
          const primaryCount = targeted.filter((t) => t.role === 'primary').length;
          return (
            <li key={m} className="head-item">
              <div className="head-line">
                <span className="fatigue-dot" style={{ background: fatigueColor(percent) }} aria-hidden="true" />
                <span className="head-main">
                  {!single && <span className="head-name">{MUSCLE_HEAD_LABELS[m]}</span>}
                  <span className="head-sub">
                    {MUSCLE_HINTS[m]} · {entry ? FATIGUE_STATUS_LABELS[entry.status] : '—'} · {formatSets(effectiveSets?.[m] ?? 0)}
                  </span>
                </span>
                <span className="head-percent num">{percent} %</span>
              </div>
              <Disclosure title="Exercices ciblés" meta={`${primaryCount} en principal`} level={3} flush className="head-exercises">
                {targeted.length === 0 ? (
                  <p className="list-empty muted">{single ? 'Aucun exercice ne cible ce muscle.' : 'Aucun exercice ne cible ce faisceau.'}</p>
                ) : (
                  <ul className="list">
                    {targeted.map(({ exercise, role }) => {
                      const last = lastLoadText(references?.get(exercise.id), exercise);
                      return (
                        <li key={exercise.id} className="list-row list-row--static head-exercise">
                          <span className="list-row-main">
                            <span className="list-row-title">{exercise.name}</span>
                            {/* Badge sous le nom : jamais coupé par les points de suspension d'un nom long. */}
                            <span className="list-row-sub num">
                              {role === 'primary' ? <span className="role-badge">Principal</span> : 'Secondaire · '}
                              {last ? `Dernière : ${last}` : 'Aucune donnée'}
                            </span>
                          </span>
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => void addToWorkout(exercise)}
                            aria-label={`Ajouter ${exercise.name} à la séance`}
                          >
                            {added === exercise.id ? <Check size={20} /> : <Plus size={20} />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Disclosure>
            </li>
          );
        })}
      </ul>
    </article>
  );
}

export function AnatomyView({ settings, onOpenWorkout }: { settings: AppSettings; onOpenWorkout?: () => void }) {
  // V12.0.1 : muscle touché sur le schéma (Pectoraux, Biceps, Quadriceps…).
  const [selected, setSelected] = useState<MapMuscle | null>(null);
  const effectiveSets = useLiveQuery(() => getEffectiveSets(Date.now()), []);
  // V13 : équilibre biomécanique sur 14 jours (seuls les déséquilibres réels sont signalés).
  const balanceSets = useLiveQuery(() => getEffectiveSets(Date.now(), BALANCE_WINDOW_DAYS), []);
  const imbalances = useMemo(() => (balanceSets ? detectImbalances(balanceSets) : []), [balanceSets]);
  const [query, setQuery] = useState('');
  const fatigue = useMuscleFatigue();
  const exercises = useLiveQuery(getExercises, []);
  const references = useLiveQuery(getExerciseReferences, []);

  // Charges de référence : recherche par nom d'exercice ou de muscle ; sans recherche, les exercices déjà faits.
  const searchResults = useMemo(() => {
    if (!exercises) return [];
    const q = normalize(query.trim());
    const list = exercises.filter((e) => {
      if (!q) return references?.has(e.id);
      const muscleNames = e.muscles.map((m) => normalize(MUSCLE_LABELS[m])).join(' ');
      return normalize(e.name).includes(q) || muscleNames.includes(q);
    });
    return list.sort(
      (a, b) => (references?.get(b.id)?.last?.at ?? 0) - (references?.get(a.id)?.last?.at ?? 0) || a.name.localeCompare(b.name, 'fr'),
    );
  }, [exercises, references, query]);

  // V10.2, V12 : une pilule par groupe (celui du faisceau principal), dans l'ordre de la carte.
  const searchGroups = useMemo(() => {
    const groups = new Map<MuscleParent, Exercise[]>();
    for (const e of searchResults) {
      const roles = rolesOf(e);
      const muscle = musclesWithRole(roles, 'primary')[0] ?? orderedMuscles(roles)[0] ?? e.muscles[0];
      if (!muscle) continue;
      const parent = parentOf(muscle);
      groups.set(parent, [...(groups.get(parent) ?? []), e]);
    }
    return MUSCLE_PARENTS.filter((p) => groups.has(p.id)).map((p) => ({ parent: p, exercises: groups.get(p.id)! }));
  }, [searchResults]);
  const searching = query.trim() !== '';

  const toggle = (muscle: MapMuscle) => setSelected((current) => (current === muscle ? null : muscle));

  return (
    <section className="view">
      <header className="view-header">
        <h1 className="title">Corps</h1>
      </header>

      <div className="panel panel-pad anatomy-map">
        <MuscleMapSVG fatigue={fatigue} selected={selected} onSelect={toggle} />
        <FatigueLegend />
      </div>

      {/* V12.0.1 : muscle touché → ses faisceaux (ou sa fiche) juste sous le schéma. */}
      {selected && (
        <MuscleGroupPanel
          key={selected}
          target={selected}
          fatigue={fatigue}
          effectiveSets={effectiveSets}
          exercises={exercises ?? []}
          references={references}
          onClose={() => setSelected(null)}
          onOpenWorkout={onOpenWorkout}
        />
      )}

      {/* V11.2 : biométrie et composition corporelle, juste sous la silhouette et sa légende. */}
      <BiometricsCard settings={settings} />

      {/* V13 : équilibre biomécanique sur 14 jours, sous la silhouette et la biométrie. */}
      {imbalances.length > 0 && (
        <div className="section">
          <h2 className="section-title">Équilibre biomécanique</h2>
          <ul className="panel list">
            {imbalances.map((im) => (
              <li key={im.id} className="list-row list-row--static balance-item">
                <span className="list-row-title">{im.title}</span>
                <span className="list-row-sub wrap">{im.detail}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-compact"
                  onClick={() => {
                    setSelected(mapMuscleOf(im.lagging[0]!));
                    window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
                  }}
                >
                  Exercices pour {muscleDisplayLabel(im.lagging[0]!)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}


      <div className="section">
        <h2 className="section-title">Charges de référence</h2>
        <label className="search-field">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher un exercice ou un muscle"
            aria-label="Rechercher un exercice ou un muscle"
            enterKeyHint="search"
          />
          {query && (
            <button type="button" className="icon-btn icon-btn--plain" onClick={() => setQuery('')} aria-label="Effacer la recherche">
              <X size={18} />
            </button>
          )}
        </label>
        {searchGroups.length === 0 ? (
          <p className="panel list-empty muted">
            {searching ? 'Aucun exercice trouvé.' : 'Vos dernières charges et records apparaîtront ici après vos premières séances.'}
          </p>
        ) : (
          <div className="disclosure-stack ref-stack">
            {searchGroups.map(({ parent, exercises: list }) => {
              const recorded = list.filter((e) => references?.has(e.id)).length;
              return (
                <Disclosure
                  key={parent.id}
                  title={parent.label}
                  meta={`${searching ? list.length : recorded} exercice${(searching ? list.length : recorded) > 1 ? 's' : ''}`}
                  forceOpen={searching && searchGroups.length <= 3}
                  flush
                  level={3}
                >
                  <ul className="list">
                    {list.map((e) => (
                      <ExerciseRefRow key={e.id} exercise={e} reference={references?.get(e.id)} />
                    ))}
                  </ul>
                </Disclosure>
              );
            })}
          </div>
        )}
      </div>

      <div className="section">
        <h2 className="section-title">Tous les muscles</h2>
        <MuscleList fatigue={fatigue} selected={selected} onSelect={toggle} />
        <p className="section-note">Calcul local : volume des séries validées sur 7 jours, récupération progressive sur 72 h.</p>
      </div>
    </section>
  );
}
