/**
 * Calculateur de disques (V8) : disques à charger PAR CÔTÉ pour atteindre une charge
 * totale avec une barre donnée. Fonction pure, testée.
 */

export const BARS = Object.freeze([
  { kg: 20, label: 'Barre 20 kg' },
  { kg: 15, label: 'Barre 15 kg' },
  { kg: 10, label: 'Barre EZ 10 kg' },
] as const);

/** Disques courants en salle, du plus lourd au plus léger. */
export const PLATES_KG = Object.freeze([20, 15, 10, 5, 2.5, 1.25] as const);

export interface PlateLoad {
  /** Disques d'un côté, du plus lourd au plus léger (à charger dans cet ordre). */
  perSide: number[];
  /** Charge réellement obtenue (barre + 2 × côté). */
  achievedKg: number;
  /** Écart restant non chargeable avec ces disques (kg). */
  remainderKg: number;
  /** Charge demandée inférieure au poids de la barre. */
  belowBar: boolean;
}

/** Méthode gloutonne : optimale pour cette série de disques (chacun divise mieux le suivant). */
export function platesPerSide(totalKg: number, barKg: number, plates: readonly number[] = PLATES_KG): PlateLoad {
  const sorted = [...plates].sort((a, b) => b - a);
  if (!(totalKg > barKg)) {
    return { perSide: [], achievedKg: barKg, remainderKg: Math.max(0, round2(totalKg - barKg)), belowBar: totalKg < barKg };
  }
  let side = round2((totalKg - barKg) / 2);
  const perSide: number[] = [];
  for (const plate of sorted) {
    while (side + 1e-9 >= plate) {
      perSide.push(plate);
      side = round2(side - plate);
    }
  }
  const loaded = perSide.reduce((sum, p) => sum + p, 0);
  const achievedKg = round2(barKg + 2 * loaded);
  return { perSide, achievedKg, remainderKg: round2(totalKg - achievedKg), belowBar: false };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
