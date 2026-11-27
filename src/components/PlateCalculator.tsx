import { useState } from 'react';
import { BARS, platesPerSide } from '../utils/plates';
import { formatKg } from '../utils/metrics';

/**
 * Calculateur de disques (V8) : disques à charger PAR CÔTÉ pour la charge saisie.
 * Le choix de barre est mémorisé sur l'appareil.
 */

const BAR_KEY = 'tracklab.bar';
const readBar = (): number => {
  const stored = Number(localStorage.getItem(BAR_KEY));
  return BARS.some((b) => b.kg === stored) ? stored : 20;
};

/** Diamètre visuel d'un disque, proportionnel à son poids. */
const plateSize = (kg: number) => 26 + Math.min(kg, 20) * 1.6;

export function PlateCalculator({ totalKg }: { totalKg: number }) {
  const [bar, setBar] = useState<number>(readBar);
  const load = platesPerSide(totalKg, bar);

  return (
    <div className="plate-calc" aria-live="polite">
      <div className="segmented segmented--compact" role="group" aria-label="Barre">
        {BARS.map((b) => (
          <button
            key={b.kg}
            type="button"
            className="segment num"
            aria-pressed={bar === b.kg}
            onClick={() => {
              setBar(b.kg);
              localStorage.setItem(BAR_KEY, String(b.kg));
            }}
          >
            {b.kg === 10 ? 'EZ 10' : b.kg} kg
          </button>
        ))}
      </div>
      {load.belowBar ? (
        <p className="section-note">Charge inférieure au poids de la barre ({bar} kg).</p>
      ) : load.perSide.length === 0 ? (
        <p className="section-note">Barre seule.</p>
      ) : (
        <>
          <p className="plate-caption">Par côté</p>
          <ol className="plate-row" aria-label={`Par côté : ${load.perSide.map((p) => `${formatKg(p)} kg`).join(', ')}`}>
            {load.perSide.map((p, i) => (
              <li key={i} className="plate num" style={{ width: plateSize(p), height: plateSize(p) }}>
                {formatKg(p)}
              </li>
            ))}
          </ol>
        </>
      )}
      {load.remainderKg > 0 && !load.belowBar && (
        <p className="section-note backup-overdue num">
          Charge exacte impossible : {formatKg(load.achievedKg)} kg chargés (reste {formatKg(load.remainderKg)} kg).
        </p>
      )}
    </div>
  );
}
