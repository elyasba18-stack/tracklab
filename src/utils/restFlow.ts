/**
 * Enchaînement après la validation d'une série (V10.1). Fonction pure, testée.
 *
 *  - Mode classique : repos lancé tout de suite si « Déclenchement auto du repos » est actif.
 *  - Mode circuit : un exercice enchaîné passe la main à l'exercice suivant du tour, sans
 *    repos ; le repos complet ne part qu'à la fin du tour (dernier exercice du circuit),
 *    et le focus revient au premier exercice du circuit pour le tour suivant.
 */
import type { TemplateItem } from '../types/workout';

export interface AfterSetInput {
  exerciseId: string;
  /** Lignes du modèle de la séance (ordre du circuit), `null` pour une séance libre. */
  items: ReadonlyArray<Pick<TemplateItem, 'exerciseId' | 'circuit'>> | null;
  /** Repos effectif de l'exercice (exercice > modèle > réglage global). */
  restSec: number;
  /** Réglage « Déclenchement auto du repos » (mode classique). */
  autoRest: boolean;
}

export interface AfterSetDecision {
  /** Durée du repos à lancer maintenant, `null` : aucun repos. */
  restSec: number | null;
  /** Exercice qui reçoit le focus (circuit), `null` : pas de déplacement. */
  focusExerciseId: string | null;
  /** Fin d'un tour de circuit. */
  endOfRound: boolean;
}

export function decideAfterSet({ exerciseId, items, restSec, autoRest }: AfterSetInput): AfterSetDecision {
  const list = items ?? [];
  const index = list.findIndex((i) => i.exerciseId === exerciseId);
  const item = index >= 0 ? list[index]! : null;

  // Exercice enchaîné : exercice suivant du tour, sans repos.
  if (item?.circuit && index + 1 < list.length) {
    return { restSec: null, focusExerciseId: list[index + 1]!.exerciseId, endOfRound: false };
  }
  // Dernier exercice d'un circuit : fin de tour, repos complet, retour au premier exercice.
  if (index > 0 && list[index - 1]!.circuit) {
    let start = index;
    while (start > 0 && list[start - 1]!.circuit) start--;
    return { restSec: restSec > 0 ? restSec : null, focusExerciseId: list[start]!.exerciseId, endOfRound: true };
  }
  // Mode classique.
  return { restSec: autoRest && restSec > 0 ? restSec : null, focusExerciseId: null, endOfRound: false };
}
