import { MUSCLE_HEAD_LABELS, MUSCLE_LABELS, MUSCLE_PARENTS, mapMusclesOfParent, type MuscleGroup } from '../types/workout';
import { MUSCLE_ROLE_LABELS, MUSCLE_ROLE_WEIGHTS, nextRole, type MuscleRole, type MuscleRoles } from '../utils/muscleRoles';

const percent = (role: MuscleRole) => `${Math.round(MUSCLE_ROLE_WEIGHTS[role] * 100)} %`;

/**
 * Grille des faisceaux (V12.2.1), commune au créateur d'exercice et à la feuille « = » :
 * groupes parents (Épaules, Pectoraux, Dos, Bras, Jambes & fessiers, Abdominaux), puis chaque
 * muscle de la silhouette ; un muscle à plusieurs faisceaux (Pectoraux, Triceps, Trapèzes…)
 * les détaille sous son nom. Un toucher : non sollicité → stabilisateur → secondaire →
 * principal → non sollicité. Tout vient du référentiel unique (`src/data/muscles.ts`).
 */
export function MuscleRoleGrid({ roles, onChange, label }: { roles: MuscleRoles; onChange: (roles: MuscleRoles) => void; label: string }) {
  const toggle = (m: MuscleGroup) => {
    const next = { ...roles };
    const value = nextRole(roles[m]);
    if (value) next[m] = value;
    else delete next[m];
    onChange(next);
  };
  const chip = (m: MuscleGroup) => {
    const role = roles[m];
    return (
      <button
        key={m}
        type="button"
        className="chip chip--role"
        data-role={role ?? 'none'}
        aria-label={`${MUSCLE_LABELS[m]} : ${role ? `${MUSCLE_ROLE_LABELS[role]} (${percent(role)})` : 'non sollicité'}. Toucher pour changer.`}
        onClick={() => toggle(m)}
      >
        {MUSCLE_HEAD_LABELS[m]}
        {role && <span className="chip-role num"> {percent(role)}</span>}
      </button>
    );
  };
  return (
    <div className="chip-groups" role="group" aria-label={label}>
      {MUSCLE_PARENTS.map((parent) => {
        const groups = mapMusclesOfParent(parent.id);
        const singles = groups.filter((g) => g.muscles.length === 1).flatMap((g) => g.muscles);
        return (
          <div key={parent.id} className="chip-group">
            <span className="chip-group-title">{parent.label}</span>
            {groups
              .filter((g) => g.muscles.length > 1)
              .map((g) => (
                <div key={g.id} className="chip-subgroup">
                  {g.label !== parent.label && <span className="chip-subgroup-title">{g.label}</span>}
                  <div className="chip-grid">{g.muscles.map(chip)}</div>
                </div>
              ))}
            {singles.length > 0 && <div className="chip-grid">{singles.map(chip)}</div>}
          </div>
        );
      })}
    </div>
  );
}
