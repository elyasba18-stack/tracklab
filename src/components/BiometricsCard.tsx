/**
 * Biométrie · Poids & Composition (V11, V11.1, déplacée dans l'onglet Corps en V11.2) :
 * poids actuel / cible / écart, « + Pesée » (tour de taille facultatif), IMC et jauge OMS,
 * composition corporelle estimée (Deurenberg et US Navy, côte à côte quand c'est possible),
 * courbe poids / masse grasse / IMC. Lecture et écriture uniquement via `db/database.ts`.
 */
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getBodyMetrics, saveBodyMetric, saveSettings, toDayKey } from '../db/database';
import type { AppSettings } from '../types/workout';
import { formatKg } from '../utils/metrics';
import { rollingAverage } from '../utils/progression';
import { BMI_CATEGORY_LABELS, BMI_GAUGE, BMI_THRESHOLDS, bmiCategory, bmiGaugePosition, computeBmi, formatBmi } from '../utils/bmi';
import {
  BODY_FAT_BAND_LABELS,
  BODY_FAT_BANDS,
  BODY_FAT_METHOD_LABELS,
  BODY_FAT_METHOD_TITLES,
  estimateBothMethods,
  estimateComposition,
  formatPct,
  type BodyComposition,
} from '../utils/bodyComposition';
import { ProgressChart } from './ProgressChart';
import { Stepper } from './SetLoggerRow';
import { Disclosure } from './Disclosure';
import { PALETTE } from '../theme';

/** Acier pour les courbes, vert réservé à l'objectif (mêmes teintes que Progression). */
const COLORS = { steel: PALETTE.steel, green: PALETTE.green, grey: PALETTE.grey } as const;
const shortDateUtc = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const formatDay = (day: number) => shortDateUtc.format(day * 86_400_000);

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

export function BiometricsCard({ settings }: { settings: AppSettings }) {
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
  const methods = estimateBothMethods(currentKg, profile);
  const sideBySide = methods.navy !== null && methods.deurenberg !== null;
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
      title="Biométrie · Poids & Composition"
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
            <p className="eyebrow">Composition corporelle estimée · {settings.sex === 'male' ? 'homme' : 'femme'}</p>
            {sideBySide ? (
              // Deux méthodes côte à côte ; la plus précise (US Navy) est mise en avant.
              <div className="comp-methods">
                {[methods.navy!, methods.deurenberg!].map((c: BodyComposition) => (
                  <div key={c.method} className={`comp-method${c.method === 'navy' ? ' comp-method--main' : ''}`}>
                    <span className="kpi-label">{BODY_FAT_METHOD_TITLES[c.method]}</span>
                    <span className="bmi-value num">{formatPct(c.bodyFatPct)} %</span>
                    <span className="kpi-label">{BODY_FAT_BAND_LABELS[c.band]}</span>
                    <dl className="comp-masses num">
                      <div>
                        <dt>Masse grasse</dt>
                        <dd>{formatKg(c.fatMassKg)} kg</dd>
                      </div>
                      <div>
                        <dt>Masse maigre</dt>
                        <dd>{formatKg(c.leanMassKg)} kg</dd>
                      </div>
                    </dl>
                  </div>
                ))}
              </div>
            ) : (
              <>
                <span className="kpi-label">{BODY_FAT_METHOD_TITLES[composition.method]}</span>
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
                <p className="section-note">
                  {composition.method === 'deurenberg'
                    ? 'Renseignez les tours de taille et de cou' + (settings.sex === 'female' ? ' et de hanches' : '') + ' dans Réglages pour l’estimation précise US Navy.'
                    : 'Indiquez votre âge dans Réglages pour comparer avec l’estimation rapide Deurenberg.'}
                </p>
              </>
            )}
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
              {sideBySide ? 'Estimations par la méthode US Navy (mensurations) et la formule de Deurenberg' : `Estimation par la ${BODY_FAT_METHOD_LABELS[composition.method]}`}, plages {settings.sex === 'male' ? 'homme' : 'femme'} de l'ACE. Ce n'est pas une mesure : une pesée par impédancemétrie ou DEXA reste plus précise.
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
