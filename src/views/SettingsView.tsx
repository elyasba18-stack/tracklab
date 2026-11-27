import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, Upload } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { exportAll, getLatestBodyMetric, importAll, parseExportPayload, saveSettings } from '../db/database';
import type { AppSettings, ExportPayload } from '../types/workout';
import { formatDuration } from '../utils/metrics';
import { Stepper, useTwoStepConfirm } from '../components/SetLoggerRow';
import { version } from '../../package.json';
import { COPILOT_ENGINE } from '../copilot/analyzer';

const REST_OPTIONS = [45, 60, 90, 120, 180] as const;

type Message = { kind: 'ok' | 'error'; text: string };

export function SettingsView({ settings }: { settings: AppSettings }) {
  const [pending, setPending] = useState<ExportPayload | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const importConfirm = useTwoStepConfirm(5000);
  const fileInput = useRef<HTMLInputElement>(null);
  const latestWeight = useLiveQuery(async () => (await getLatestBodyMetric())?.weightKg ?? null, []);

  useEffect(() => {
    navigator.storage
      ?.persisted?.()
      .then(setPersisted)
      .catch(() => setPersisted(null));
  }, []);

  const update = (patch: Partial<AppSettings>) => void saveSettings({ ...settings, ...patch });

  async function handleExport() {
    const payload = await exportAll();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `tracklab-${payload.exportedAt.slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage({
      kind: 'ok',
      text: `Export prêt : ${payload.workouts.length} séances, ${payload.sets.length} séries.`,
    });
  }

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    importConfirm.reset();
    try {
      let raw: unknown;
      try {
        raw = JSON.parse(await file.text());
      } catch {
        throw new Error("Import invalide : le fichier n'est pas un JSON lisible.");
      }
      setPending(parseExportPayload(raw));
      setMessage(null);
    } catch (err) {
      setPending(null);
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Fichier illisible.' });
    }
  }

  async function applyImport() {
    if (!pending) return;
    try {
      await importAll(pending, 'replace');
      setMessage({ kind: 'ok', text: `Import terminé : ${pending.workouts.length} séances restaurées.` });
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : "L'import a échoué." });
    }
    setPending(null);
  }

  return (
    <section className="view">
      <header className="view-header">
        <h1 className="title">Réglages</h1>
      </header>

      <div className="section">
        <h2 className="section-title">Minuteur de repos</h2>
        <div className="panel">
          <div className="panel-pad">
            <div className="segmented" role="group" aria-label="Durée de repos par défaut">
              {REST_OPTIONS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  className="segment num"
                  aria-pressed={settings.restSeconds === sec}
                  onClick={() => update({ restSeconds: sec })}
                >
                  {formatDuration(sec)}
                </button>
              ))}
            </div>
          </div>
          <ul className="list list--bordered">
            <li>
              <button type="button" role="switch" aria-checked={settings.vibration} className="list-row" onClick={() => update({ vibration: !settings.vibration })}>
                <span className="list-row-main">
                  <span className="list-row-title">Vibration</span>
                </span>
                <span className="switch" aria-hidden="true" />
              </button>
            </li>
            <li>
              <button type="button" role="switch" aria-checked={settings.sound} className="list-row" onClick={() => update({ sound: !settings.sound })}>
                <span className="list-row-main">
                  <span className="list-row-title">Bip sonore</span>
                </span>
                <span className="switch" aria-hidden="true" />
              </button>
            </li>
          </ul>
        </div>
        <p className="section-note">Le minuteur démarre à chaque série validée.</p>
      </div>

      <div className="section">
        <h2 className="section-title">Poids de corps</h2>
        <div className="panel">
          <div className="panel-pad">
            <Stepper
              label="Poids de corps par défaut"
              unit={latestWeight !== null && latestWeight !== undefined ? 'kg · remplacé par vos mesures' : 'kg · utilisé sans mesure'}
              value={settings.defaultBodyweightKg}
              step={0.5}
              decimals={1}
              max={250}
              onChange={(defaultBodyweightKg) => update({ defaultBodyweightKg })}
            />
          </div>
          <ul className="list list--bordered">
            <li>
              <button
                type="button"
                role="switch"
                aria-checked={settings.targetWeightKg !== null}
                className="list-row"
                onClick={() =>
                  update({ targetWeightKg: settings.targetWeightKg === null ? Math.round(latestWeight ?? 70) : null })
                }
              >
                <span className="list-row-main">
                  <span className="list-row-title">Suivre un objectif</span>
                </span>
                <span className="switch" aria-hidden="true" />
              </button>
            </li>
          </ul>
          {settings.targetWeightKg !== null && (
            <div className="panel-pad list--bordered">
              <Stepper
                label="Objectif"
                unit="kg"
                value={settings.targetWeightKg}
                step={0.5}
                decimals={1}
                max={400}
                onChange={(targetWeightKg) => update({ targetWeightKg })}
              />
            </div>
          )}
        </div>
        <p className="section-note">
          Le poids de corps sert à la charge effective des exercices au poids du corps (PDC + lest). L'objectif s'affiche en
          pointillés verts dans Progression.
        </p>
      </div>

      <div className="section">
        <h2 className="section-title">Données</h2>
        <ul className="panel list">
          <li>
            <button type="button" className="list-row" onClick={() => void handleExport()}>
              <Download size={20} className="accent" aria-hidden="true" />
              <span className="list-row-main">
                <span className="list-row-title">Exporter en JSON</span>
                <span className="list-row-sub">Sauvegarde complète du suivi</span>
              </span>
            </button>
          </li>
          <li>
            <button type="button" className="list-row" onClick={() => fileInput.current?.click()}>
              <Upload size={20} className="accent" aria-hidden="true" />
              <span className="list-row-main">
                <span className="list-row-title">Importer un JSON</span>
                <span className="list-row-sub">Remplace toutes les données actuelles</span>
              </span>
            </button>
            <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(e) => void handleFile(e)} />
          </li>
        </ul>

        {pending && (
          <div className="panel panel-pad import-preview">
            <p className="num">
              {pending.exercises.length} exercices, {pending.workouts.length} séances, {pending.sets.length} séries, {pending.bodyMetrics.length} mesures, {pending.templates.length} modèles
              <span className="muted"> · exporté le {pending.exportedAt.slice(0, 10)}</span>
            </p>
            <p className="muted">Les données actuelles de l'appareil seront remplacées.</p>
            <div className="button-row">
              <button type="button" className="btn btn-ghost" onClick={() => setPending(null)}>
                Annuler
              </button>
              <button
                type="button"
                className={`btn ${importConfirm.armed ? 'btn-danger-solid' : 'btn-danger'}`}
                onClick={() => importConfirm.trigger(() => void applyImport())}
              >
                {importConfirm.armed ? 'Confirmer' : 'Remplacer'}
              </button>
            </div>
          </div>
        )}

        {message && (
          <p className={message.kind === 'error' ? 'section-note error' : 'section-note'} role="status">
            {message.text}
          </p>
        )}
      </div>

      <div className="section">
        <h2 className="section-title">À propos</h2>
        <ul className="panel list">
          <li className="list-row list-row--static">
            <span className="list-row-main">
              <span className="list-row-title">Version</span>
            </span>
            <span className="list-row-value num">v{version}</span>
          </li>
          <li className="list-row list-row--static">
            <span className="list-row-main">
              <span className="list-row-title">Copilote d'analyse</span>
              <span className="list-row-sub">
                {COPILOT_ENGINE.mode === 'local' ? 'Moteur local, hors ligne' : 'Moteur distant'} · endpoint externe{' '}
                {COPILOT_ENGINE.remoteEnabled ? 'activé' : 'désactivé'}
              </span>
            </span>
            <span className="list-row-value">Lecture seule</span>
          </li>
          <li className="list-row list-row--static">
            <span className="list-row-main">
              <span className="list-row-title">Stockage</span>
              <span className="list-row-sub">Sur cet appareil uniquement</span>
            </span>
            <span className="list-row-value">
              {persisted === null ? '—' : persisted ? 'Persistant' : 'Non garanti'}
            </span>
          </li>
        </ul>
      </div>
    </section>
  );
}
