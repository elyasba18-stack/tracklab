import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Search, X } from 'lucide-react';
import { getExerciseReferences, getExercises, type ExerciseReference } from '../db/database';
import { MUSCLE_GROUPS, MUSCLE_LABELS, type AppSettings, type Exercise, type MuscleGroup } from '../types/workout';
import { FATIGUE_STATUS_LABELS, fatigueColor } from '../utils/muscleFatigue';
import { MUSCLE_ROLE_LABELS, MUSCLE_ROLES, musclesWithRole, orderedMuscles, rolesOf, type MuscleRole } from '../utils/muscleRoles';
import { formatChrono, formatDistance, formatDuration, formatKg, formatSetSummary } from '../utils/metrics';
import { Disclosure } from '../components/Disclosure';
import { BiometricsCard } from '../components/BiometricsCard';
import { FatigueLegend, MuscleList, MuscleMapSVG, useMuscleFatigue } from '../components/MuscleMapSVG';

const dateFormatter = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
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
    </li>
  );
}

export function AnatomyView({ settings }: { settings: AppSettings }) {
  const [selected, setSelected] = useState<MuscleGroup | null>(null);
  const [query, setQuery] = useState('');
  const fatigue = useMuscleFatigue();
  const exercises = useLiveQuery(getExercises, []);
  const references = useLiveQuery(getExerciseReferences, []);

  const exerciseById = useMemo(() => new Map((exercises ?? []).map((e) => [e.id, e])), [exercises]);
  // Exercices du muscle choisi, par rôle (principal, secondaire, stabilisateur), puis par nom.
  const byRole = useMemo(() => {
    const groups: Record<MuscleRole, Exercise[]> = { primary: [], secondary: [], tertiary: [] };
    if (!selected || !exercises) return groups;
    for (const e of exercises) {
      const role = rolesOf(e)[selected];
      if (role) groups[role].push(e);
    }
    for (const role of MUSCLE_ROLES) groups[role].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    return groups;
  }, [exercises, selected]);
  const matchingCount = MUSCLE_ROLES.reduce((n, r) => n + byRole[r].length, 0);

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

  // V10.2 : une pilule par muscle principal, dans l'ordre de la carte.
  const searchGroups = useMemo(() => {
    const groups = new Map<MuscleGroup, Exercise[]>();
    for (const e of searchResults) {
      const roles = rolesOf(e);
      const muscle = musclesWithRole(roles, 'primary')[0] ?? orderedMuscles(roles)[0] ?? e.muscles[0];
      if (!muscle) continue;
      groups.set(muscle, [...(groups.get(muscle) ?? []), e]);
    }
    return MUSCLE_GROUPS.filter((m) => groups.has(m)).map((m) => ({ muscle: m, exercises: groups.get(m)! }));
  }, [searchResults]);
  const searching = query.trim() !== '';

  const entry = selected ? fatigue?.[selected] : undefined;
  const toggle = (m: MuscleGroup) => setSelected((current) => (current === m ? null : m));

  return (
    <section className="view">
      <header className="view-header">
        <h1 className="title">Corps</h1>
      </header>

      <div className="panel panel-pad anatomy-map">
        <MuscleMapSVG fatigue={fatigue} selected={selected} onSelect={toggle} />
        <FatigueLegend />
      </div>

      {/* V11.2 : biométrie et composition corporelle, juste sous la silhouette et sa légende. */}
      <BiometricsCard settings={settings} />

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
                  entry.lastExerciseId && exerciseById.get(entry.lastExerciseId) ? ` · ${exerciseById.get(entry.lastExerciseId)?.name}` : ''
                }`
              : 'Aucune séance ces 7 derniers jours.'}
          </p>

          <h3 className="section-title muscle-card-subtitle">
            Exercices <span className="num">({matchingCount})</span>
          </h3>
          {matchingCount === 0 && <p className="list-empty muted">Aucun exercice associé.</p>}
          {MUSCLE_ROLES.filter((role) => byRole[role].length > 0).map((role) => (
            <div key={role} className="ref-group">
              <p className="ref-group-title">
                {role === 'primary' ? 'Principal' : role === 'secondary' ? 'Secondaire' : 'Stabilisateur'}
                <span className="num"> · {byRole[role].length}</span>
              </p>
              <ul className="list list--bordered">
                {byRole[role].map((e) => (
                  <ExerciseRefRow key={e.id} exercise={e} reference={references?.get(e.id)} />
                ))}
              </ul>
            </div>
          ))}
        </article>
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
            {searchGroups.map(({ muscle, exercises: list }) => {
              const recorded = list.filter((e) => references?.has(e.id)).length;
              return (
                <Disclosure
                  key={muscle}
                  title={MUSCLE_LABELS[muscle]}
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
