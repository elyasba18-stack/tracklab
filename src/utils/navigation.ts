/**
 * Navigation entre onglets (V13) : ouvrir la courbe de progression d'un exercice depuis le
 * Carnet ou l'onglet Corps. Événement local, sans donnée hors de l'appareil.
 */
export const OPEN_PROGRESS_EVENT = 'tracklab:open-progress';

export function openExerciseProgress(exerciseId: string): void {
  window.dispatchEvent(new CustomEvent<string>(OPEN_PROGRESS_EVENT, { detail: exerciseId }));
}
