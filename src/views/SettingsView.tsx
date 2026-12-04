import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, Eye, EyeOff, FileSpreadsheet, FileText, LocateOff, RefreshCw, RotateCcw, Upload, Wifi, X } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  getDataStats,
  getExercises,
  getSettings,
  HEIGHT_RANGE_CM,
  PROFILE_RANGES,
  getLatestBodyMetric,
  importAll,
  importCsvBodyMetrics,
  importCsvExercises,
  importCsvSessions,
  markBackupDone,
  parseExportPayload,
  saveSettings,
} from '../db/database';
import type { AppSettings, ExportPayload } from '../types/workout';
import { formatDuration } from '../utils/metrics';
import { canShareFiles, readSharePreference, shareOrDownload, writeSharePreference } from '../utils/download';
import { exportBodyMetricsCsv, exportFullBackupJson, exportReportPdf, exportWorkoutsCsv, type ExportFile } from '../db/exports';
import { Stepper, useTwoStepConfirm } from '../components/SetLoggerRow';
import { version } from '../../package.json';
import { COPILOT_ENGINE } from '../copilot/analyzer';
import {
  testGeminiConnection,
  type ConnectionStatus,
} from '../copilot/gemini-parser';
import {
  activeModel,
  AUTO_MODEL,
  clearGeminiKey,
  looksLikeGeminiKey,
  saveGeminiKey,
  saveGeminiModel,
  saveModelCache,
  saveShareContext,
  useGeminiConfig,
  useModelCache,
  useOnline,
} from '../geminiConfig';
import { clearConversation, exchangeCount, useConversation } from '../copilot/conversation';
import {
  analyzeCsvText,
  analyzeJsonValue,
  analyzePdfItems,
  describeFile,
  formatImportTotals,
  formatOf,
  profilePatch,
  type FileAnalysis,
  type ImportedProfile,
  type ImportTotals,
} from '../utils/universalImporter';
import { forgetLastPosition, readLastPosition } from '../lastPosition';
import { clearCartoKey, looksLikeCartoKey, saveCartoKey, useCartoKey } from '../mapConfig';
import {
  backupStatus,
  BACKUP_REMINDER_DAYS,
} from '../utils/export';
import { applyPwaUpdate, checkForUpdate, usePwaState, type ManualCheckResult, type PwaState } from '../pwa';

const REST_OPTIONS = [45, 60, 90, 120, 180] as const;
const COMPOUND_REST_OPTIONS = [90, 120, 150, 180, 240] as const;

interface ImportReport {
  ok: boolean;
  /** « bilan.pdf — PDF · séances + biométrie », un par fichier. */
  files: string[];
  totals: string;
}

type Message = { kind: 'ok' | 'error'; text: string };

const longDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

const PWA_LABELS: Record<PwaState, { title: string; sub: string }> = {
  'offline-ready': { title: 'Prêt hors ligne', sub: "L'app démarre et fonctionne sans réseau" },
  'update-available': { title: 'Mise à jour disponible', sub: 'Téléchargée, appliquée au rechargement' },
  installing: { title: 'Installation…', sub: 'Mise en cache de l’app pour le mode hors ligne' },
  dev: { title: 'Mode développement', sub: 'Service Worker actif uniquement sur le build (npm run preview)' },
  unsupported: { title: 'Non pris en charge', sub: 'Ce navigateur ne gère pas le mode hors ligne' },
  error: { title: 'Erreur', sub: "L'enregistrement du Service Worker a échoué" },
};

/** Télécharge un fichier généré localement (aucun envoi réseau). */
const CONNECTION_LABELS: Record<ConnectionStatus | 'untested', string> = {
  connected: 'Connecté',
  'missing-key': 'Clé non configurée',
  'invalid-key': 'Erreur : clé refusée',
  offline: 'Erreur / Hors ligne',
  error: 'Erreur',
  untested: 'Non testée',
};

/** Réglages du copilote IA : clé Google AI Studio (locale), modèle, test de connexion. */
/** Fond de carte du Parcours (V8) : clé CARTO facultative, stockée sur l'appareil. */
function MapSection() {
  const [lastKnown, setLastKnown] = useState(() => readLastPosition() !== null);
  const key = useCartoKey();
  const [draft, setDraft] = useState('');
  return (
    <div className="section">
      <h2 className="section-title">Parcours & carte</h2>
      <div className="panel">
        <div className="list-row list-row--static">
          <span className="list-row-main">
            <span className="list-row-title">Fond de carte</span>
            <span className="list-row-sub">{key ? 'CARTO Dark Matter (clé enregistrée)' : 'OpenStreetMap assombri (sans clé)'}</span>
          </span>
        </div>
        <form
          className="panel-pad gemini-form list--bordered"
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.trim()) return;
            saveCartoKey(draft);
            setDraft('');
          }}
        >
          <label className="gemini-key">
            <span className="sr-only">Clé CARTO Basemaps</span>
            <input
              type="password"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={key ? 'Remplacer la clé CARTO' : 'Clé CARTO (facultative)'}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
            />
          </label>
          {draft.trim() !== '' && !looksLikeCartoKey(draft) && <p className="section-note backup-overdue">Format inhabituel pour une clé CARTO.</p>}
          <div className="button-row">
            <button type="submit" className="btn btn-primary" disabled={!draft.trim()}>
              Enregistrer la clé
            </button>
            {key && (
              <button type="button" className="btn btn-danger" onClick={clearCartoKey}>
                Supprimer
              </button>
            )}
          </div>
          <p className="section-note">
            Clé gratuite sur carto.com/basemaps (compte requis). Elle reste sur cet appareil, hors des sauvegardes. Le serveur de tuiles voit
            seulement la zone affichée, jamais vos traces GPS.
          </p>
        </form>
      </div>
      <div className="panel gps-prefs">
        <div className="list-row list-row--static">
          <span className="list-row-main">
            <span className="list-row-title">Position de départ de la carte</span>
            <span className="list-row-sub">{lastKnown ? 'Dernière position précise (≤ 50 m) gardée sur cet appareil' : 'Aucune position gardée'}</span>
          </span>
          <button
            type="button"
            className="icon-btn icon-btn--plain"
            disabled={!lastKnown}
            onClick={() => {
              forgetLastPosition();
              setLastKnown(false);
            }}
            aria-label="Oublier la dernière position connue"
          >
            <LocateOff size={20} />
          </button>
        </div>
      </div>
    </div>
  );
}

const CHECK_MESSAGES: Record<ManualCheckResult | 'checking', string> = {
  checking: 'Vérification…',
  found: 'Nouvelle version trouvée : actualisation…',
  'up-to-date': 'Application déjà à jour',
  offline: 'Hors ligne : vérification impossible pour le moment.',
  error: 'Serveur injoignable : réessayez plus tard.',
  unavailable: 'Vérification indisponible dans ce navigateur (ou en développement).',
};

/** « Vérifier les mises à jour » (V8.2) : interroge `registration.update()`, recharge si trouvée. */
function UpdateCheckButton() {
  const [status, setStatus] = useState<ManualCheckResult | 'checking' | null>(null);
  return (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-block"
        disabled={status === 'checking' || status === 'found'}
        onClick={() => {
          setStatus('checking');
          void checkForUpdate().then(setStatus, () => setStatus('error'));
        }}
      >
        <RefreshCw size={18} aria-hidden="true" className={status === 'checking' ? 'spin' : undefined} />
        Vérifier les mises à jour
      </button>
      <p className={`section-note update-check-status${status === 'up-to-date' ? ' copilot-feedback' : ''}`} role="status" aria-live="polite">
        {status ? CHECK_MESSAGES[status] : ''}
      </p>
    </>
  );
}

function GeminiSection() {
  const config = useGeminiConfig();
  const online = useOnline();
  const [draft, setDraft] = useState('');
  const [visible, setVisible] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ status: ConnectionStatus; message: string } | null>(null);
  const modelCache = useModelCache();
  const current = activeModel(config.model, modelCache);
  const conversation = useConversation();

  const status: ConnectionStatus | 'untested' = !config.apiKey ? 'missing-key' : (result?.status ?? 'untested');
  const masked = config.apiKey ? `${config.apiKey.slice(0, 4)}••••${config.apiKey.slice(-4)}` : null;

  async function runTest() {
    setTesting(true);
    const test = await testGeminiConnection({ apiKey: config.apiKey ?? '', online });
    if (test.models.length > 0) saveModelCache(test.models);
    setResult(test);
    setTesting(false);
  }

  return (
    <div className="section">
      <h2 className="section-title">Copilote IA</h2>
      <div className="panel">
        <div className="list-row list-row--static">
          <span className="list-row-main">
            <span className="list-row-title">État</span>
            <span className="list-row-sub">{masked ? `Clé enregistrée : ${masked}` : 'Aucune clé : analyse locale uniquement'}</span>
          </span>
          <span className={`connection-badge connection-badge--${status}`}>{CONNECTION_LABELS[status]}</span>
        </div>

        <form
          className="panel-pad gemini-form list--bordered"
          onSubmit={(e) => {
            e.preventDefault();
            if (!draft.trim()) return;
            saveGeminiKey(draft);
            setDraft('');
            setVisible(false);
            setResult(null);
          }}
        >
          <label className="gemini-key">
            <span className="sr-only">Clé API Google AI Studio</span>
            <input
              type={visible ? 'text' : 'password'}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={config.apiKey ? 'Remplacer la clé (AIza…)' : 'Coller votre clé (AIza…)'}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              inputMode="text"
            />
            <button type="button" className="icon-btn icon-btn--plain" onClick={() => setVisible((v) => !v)} aria-label={visible ? 'Masquer la clé' : 'Afficher la clé'}>
              {visible ? <EyeOff size={20} /> : <Eye size={20} />}
            </button>
          </label>
          {draft.trim() !== '' && !looksLikeGeminiKey(draft) && (
            <p className="section-note backup-overdue">Format inhabituel : une clé Google AI Studio commence par « AIza ».</p>
          )}
          <div className="button-row">
            <button type="submit" className="btn btn-primary" disabled={!draft.trim()}>
              Enregistrer la clé
            </button>
            {config.apiKey && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  clearGeminiKey();
                  setResult(null);
                }}
              >
                Supprimer
              </button>
            )}
          </div>
        </form>

        <div className="panel-pad list--bordered gemini-model">
          <label className="section">
            <span className="section-title">Modèle</span>
            <select
              className="select"
              value={config.model}
              onChange={(e) => {
                saveGeminiModel(e.target.value);
                setResult(null);
              }}
            >
              <option value={AUTO_MODEL}>Automatique (flash le plus récent)</option>
              {(modelCache?.models ?? []).map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
              {config.model !== AUTO_MODEL && !(modelCache?.models ?? []).includes(config.model) && <option value={config.model}>{config.model}</option>}
            </select>
          </label>
          <div className="list-row list-row--static list-row--flush">
            <span className="list-row-main">
              <span className="list-row-title">Modèle rapide</span>
              <span className="list-row-sub num">{current ?? 'Détecté au premier usage ou avec « Tester la connexion »'}</span>
            </span>
            <span className="model-badge">{current ? 'Détecté' : '—'}</span>
          </div>
          <div className="list-row list-row--static list-row--flush">
            <span className="list-row-main">
              <span className="list-row-title">Réflexion</span>
              <span className="list-row-sub">Budget de réflexion nul : réponse la plus rapide</span>
            </span>
            <span className="list-row-value">Rapide / Bas</span>
          </div>
          <button type="button" role="switch" aria-checked={config.shareContext} className="circuit-toggle" onClick={() => saveShareContext(!config.shareContext)}>
            <span>
              Partager le contexte d’entraînement
              <span className="toggle-sub">Fatigue 72 h et dernières charges, pour des séances plus justes. Désactivé : seules vos phrases partent.</span>
            </span>
            <span className="switch" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-block"
            onClick={clearConversation}
            disabled={exchangeCount(conversation) === 0}
          >
            <RotateCcw size={18} aria-hidden="true" />
            Vider la mémoire de discussion{exchangeCount(conversation) > 0 ? ` (${exchangeCount(conversation)})` : ''}
          </button>
          <p className="section-note num">
            Modèle choisi : {config.model === AUTO_MODEL ? 'automatique' : config.model}
            {modelCache ? ` · liste mise à jour le ${new Date(modelCache.at).toLocaleDateString('fr-FR')}` : ''}
          </p>
          <button type="button" className="btn btn-ghost btn-block" onClick={() => void runTest()} disabled={testing || !config.apiKey}>
            <Wifi size={18} aria-hidden="true" />
            {testing ? 'Test en cours…' : 'Tester la connexion'}
          </button>
          {result && <p className={`section-note${result.status === 'connected' ? ' copilot-feedback' : ' error'}`}>{result.message}</p>}
        </div>
      </div>
      <p className="section-note">
        Clé gratuite sur aistudio.google.com. Elle reste sur cet appareil (hors des sauvegardes). Sont envoyés à Google : la phrase
        saisie, la discussion en cours (en mémoire, effacée après 30 min) et la liste des exercices ; le contexte d’entraînement
        seulement si vous l’activez. Hors ligne ou sans clé, l’analyse locale prend le relais. Rien n’est enregistré sans votre
        validation.
      </p>
    </div>
  );
}

const formatBytes = (bytes: number): string =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} Ko` : `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`;

type SettingsTab = 'training' | 'system';
const SETTINGS_TABS: ReadonlyArray<{ id: SettingsTab; label: string }> = [
  { id: 'training', label: 'Entraînement & Données' },
  { id: 'system', label: 'Système & IA' },
];
const TAB_STORAGE = 'tracklab.settings.tab';
const readTab = (): SettingsTab => {
  try {
    return sessionStorage.getItem(TAB_STORAGE) === 'system' ? 'system' : 'training';
  } catch {
    return 'training';
  }
};

export function SettingsView({ settings }: { settings: AppSettings }) {
  // Réglages en deux onglets (V10) : Entraînement & Données / Système & IA.
  const [tab, setTab] = useState<SettingsTab>(readTab);
  const selectTab = (next: SettingsTab) => {
    setTab(next);
    try {
      sessionStorage.setItem(TAB_STORAGE, next);
    } catch {
      /* onglet non mémorisé : sans gêne */
    }
  };
  const [pending, setPending] = useState<ExportPayload | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [toast, setToast] = useState<{ text: string; warn: boolean; id: number } | null>(null);
  const showToast = (text: string, warn = false) => setToast({ text, warn, id: Date.now() });
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), toast.warn ? 9000 : 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);
  const [importing, setImporting] = useState(false);
  // V11.3 : partage natif des exports (Android : Drive, WhatsApp…), avec repli sur le téléchargement.
  const shareSupported = canShareFiles();
  const [shareExports, setShareExports] = useState(readSharePreference);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const importConfirm = useTwoStepConfirm(5000);
  const fileInput = useRef<HTMLInputElement>(null);
  const latestWeight = useLiveQuery(async () => (await getLatestBodyMetric())?.weightKg ?? null, []);
  const stats = useLiveQuery(getDataStats, []);
  const pwa = usePwaState();
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const backup = backupStatus(settings.lastBackupAt, Date.now());

  useEffect(() => {
    navigator.storage
      ?.persisted?.()
      .then(setPersisted)
      .catch(() => setPersisted(null));
    navigator.storage
      ?.estimate?.()
      .then((e) => setStorage({ usage: e.usage ?? 0, quota: e.quota ?? 0 }))
      .catch(() => setStorage(null));
  }, [stats]);

  const update = (patch: Partial<AppSettings>) => void saveSettings({ ...settings, ...patch });

  /**
   * Exports (V10.3.1) : chaque fichier est construit après la lecture complète des tables,
   * téléchargé (URL gardée 15 s pour Android), puis confirmé par un toast avec le décompte
   * exact, ou un avertissement si rien n'est enregistré dans ce navigateur.
   */
  async function runExport(build: () => Promise<ExportFile>, afterDownload?: (now: number) => Promise<void>) {
    try {
      const now = Date.now();
      const file = await build();
      const result = await shareOrDownload(file.fileName, file.content, file.mimeType, shareExports);
      if (result === 'cancelled') {
        showToast('Partage annulé : aucun fichier envoyé.', true);
        return;
      }
      if (afterDownload && !file.empty) await afterDownload(now);
      showToast(result === 'shared' ? file.summary.replace(/^Exporté/, 'Partagé') : file.summary, file.empty);
    } catch (err) {
      showToast(err instanceof Error ? `Export impossible : ${err.message}` : 'Export impossible.', true);
    }
  }

  const handleExport = () => runExport(exportFullBackupJson, markBackupDone);
  const handleSetsCsv = () => runExport(exportWorkoutsCsv);
  const handleBodyweightCsv = () => runExport(exportBodyMetricsCsv);
  const handleReportPdf = () => runExport(exportReportPdf);

  /**
   * Import universel (V10.3) : JSON, CSV et PDF, plusieurs fichiers. Une sauvegarde TrackLab
   * (JSON) remplace tout après confirmation et s'importe seule ; tout autre fichier est
   * analysé (`src/utils/universalImporter.ts` : colonnes notées par en-tête et contenu,
   * type de données détecté) puis ajouté en complément, sans doublon.
   */
  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (files.length === 0) return;
    importConfirm.reset();
    setPending(null);
    setMessage(null);
    setReport(null);
    setImporting(true);
    try {
      const knownExercises = (await getExercises()).map((x) => x.name);
      const analyses: FileAnalysis[] = [];
      const backups: unknown[] = [];
      for (const file of files) {
        const format = formatOf(file);
        if (format === 'json') {
          let raw: unknown;
          try {
            raw = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
          } catch {
            throw new Error(`${file.name} : JSON illisible.`);
          }
          const analysis = analyzeJsonValue(raw, file.name, { knownExercises });
          if (analysis.kind === 'backup') backups.push(raw);
          analyses.push(analysis);
        } else if (format === 'pdf') {
          const { extractPdfTextItems } = await import('../utils/pdfText');
          let items;
          try {
            items = await extractPdfTextItems(await file.arrayBuffer());
          } catch {
            throw new Error(`${file.name} : PDF illisible (protégé par mot de passe ou endommagé).`);
          }
          analyses.push(analyzePdfItems(items, file.name, { knownExercises }));
        } else if (format === 'csv') analyses.push(analyzeCsvText(await file.text(), file.name, { knownExercises }));
        else analyses.push({ fileName: file.name, format: 'csv', kind: 'unknown', plan: { sessions: [], metrics: [], exercises: [], sections: [], skippedRows: 0, heightCm: null, profile: {} }, kinds: [] });
      }

      if (backups.length > 0) {
        if (files.length > 1) {
          setMessage({ kind: 'error', text: 'Importez la sauvegarde TrackLab seule (elle remplace toutes les données), puis les autres fichiers.' });
          return;
        }
        setPending(parseExportPayload(backups[0]));
        return;
      }

      const totals: ImportTotals = { workouts: 0, sets: 0, metrics: 0, exercisesCreated: 0, duplicates: 0 };
      for (const { plan } of analyses) {
        if (plan.metrics.length) {
          // Pesées d'abord : le poids de corps du jour sert aux séries au poids du corps.
          const r = await importCsvBodyMetrics(plan.metrics);
          totals.metrics += r.metrics;
          totals.duplicates += r.duplicates;
        }
        if (plan.exercises.length) {
          const r = await importCsvExercises(plan.exercises.map((x) => ({ exercise: x.name, category: x.category, muscle: x.muscle })));
          totals.exercisesCreated += r.exercisesCreated;
        }
        if (plan.sessions.length) {
          const r = await importCsvSessions(plan.sessions);
          totals.workouts += r.workouts;
          totals.sets += r.sets;
          totals.exercisesCreated += r.exercisesCreated;
          totals.duplicates += r.duplicates;
        }
      }
      const found = Object.assign({}, ...analyses.map((a) => a.plan.profile)) as ImportedProfile;
      if (Object.keys(found).length > 0) {
        const current = await getSettings();
        const patch = profilePatch(current, found);
        if (patch.changes.length) {
          await saveSettings({ ...current, ...patch.values });
          totals.profile = patch.changes;
        }
      }
      const nothing = totals.workouts + totals.metrics + totals.exercisesCreated === 0 && totals.duplicates === 0 && !totals.profile?.length;
      setReport({ ok: !nothing, files: analyses.map(describeFile), totals: nothing ? 'Aucune donnée importée : colonnes non reconnues.' : formatImportTotals(totals) });
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? `Import interrompu : ${err.message}` : 'Import interrompu.' });
    } finally {
      setImporting(false);
    }
  }

  async function applyImport() {
    if (!pending) return;
    try {
      await importAll(pending, 'replace');
      setMessage({
        kind: 'ok',
        text: `Import terminé : ${pending.workouts.length} séances, ${pending.bodyMetrics.length} pesées, ${pending.exercises.length} exercices, ${pending.templates.length} modèles restaurés.`,
      });
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : "L'import a échoué." });
    }
    setPending(null);
  }

  return (
    <section className="view">
      {toast && (
        <div key={toast.id} className={`toast glass${toast.warn ? ' toast--warn' : ''}`} role="status" aria-live="polite">
          <p className="toast-text">{toast.text}</p>
          <button type="button" className="icon-btn icon-btn--plain" onClick={() => setToast(null)} aria-label="Fermer la confirmation">
            <X size={18} />
          </button>
        </div>
      )}
      <header className="view-header">
        <h1 className="title">Réglages</h1>
      </header>

      <div className="segmented settings-tabs" role="tablist" aria-label="Catégorie de réglages">
        {SETTINGS_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            className="segment"
            aria-selected={tab === t.id}
            aria-pressed={tab === t.id}
            onClick={() => selectTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'training' && (
        <>
      <div className="section">
        <h2 className="section-title">Profil & poids</h2>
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
          {/* V11 : taille, pour l'IMC (Progression → Biométrie · Poids & IMC). */}
          <ul className="list list--bordered">
            <li>
              <button
                type="button"
                role="switch"
                aria-checked={settings.heightCm !== null}
                className="list-row"
                onClick={() => update({ heightCm: settings.heightCm === null ? 175 : null })}
              >
                <span className="list-row-main">
                  <span className="list-row-title">Indiquer ma taille</span>
                  <span className="list-row-sub">Calcul de l'IMC actuel et cible</span>
                </span>
                <span className="switch" aria-hidden="true" />
              </button>
            </li>
          </ul>
          {settings.heightCm !== null && (
            <div className="panel-pad list--bordered">
              <Stepper
                label="Taille"
                unit="cm"
                value={settings.heightCm}
                step={1}
                decimals={0}
                max={HEIGHT_RANGE_CM.max}
                onChange={(heightCm) => update({ heightCm: Math.max(HEIGHT_RANGE_CM.min, heightCm) })}
              />
            </div>
          )}
          {/* V11.1 : sexe, âge et mensurations, pour la composition corporelle (Progression). */}
          <div className="panel-pad list--bordered profile-sex">
            <span className="list-row-title">Sexe</span>
            <div className="segmented segmented--compact" role="group" aria-label="Sexe">
              {(
                [
                  ['male', 'Homme'],
                  ['female', 'Femme'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className="segment"
                  aria-pressed={settings.sex === value}
                  onClick={() => update({ sex: settings.sex === value ? null : value })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <ul className="list list--bordered">
            <li>
              <button
                type="button"
                role="switch"
                aria-checked={settings.ageYears !== null}
                className="list-row"
                onClick={() => update({ ageYears: settings.ageYears === null ? 30 : null })}
              >
                <span className="list-row-main">
                  <span className="list-row-title">Indiquer mon âge</span>
                </span>
                <span className="switch" aria-hidden="true" />
              </button>
            </li>
          </ul>
          {settings.ageYears !== null && (
            <div className="panel-pad list--bordered">
              <Stepper
                label="Âge"
                unit="ans"
                value={settings.ageYears}
                step={1}
                decimals={0}
                max={PROFILE_RANGES.age.max}
                onChange={(ageYears) => update({ ageYears: Math.max(PROFILE_RANGES.age.min, ageYears) })}
              />
            </div>
          )}
          <ul className="list list--bordered">
            <li>
              <button
                type="button"
                role="switch"
                aria-checked={settings.waistCm !== null}
                className="list-row"
                onClick={() =>
                  update(
                    settings.waistCm === null
                      ? { waistCm: 85, neckCm: settings.neckCm ?? 38, hipCm: settings.sex === 'female' ? (settings.hipCm ?? 95) : settings.hipCm }
                      : { waistCm: null, neckCm: null, hipCm: null },
                  )
                }
              >
                <span className="list-row-main">
                  <span className="list-row-title">Mensurations (calcul US Navy précis)</span>
                  <span className="list-row-sub">Tours de taille et de cou{settings.sex === 'female' ? ', de hanches' : ''} : estimation US Navy</span>
                </span>
                <span className="switch" aria-hidden="true" />
              </button>
            </li>
          </ul>
          {settings.waistCm !== null && (
            <div className="panel-pad list--bordered profile-measures">
              <Stepper
                label="Tour de taille"
                unit="cm · tour de taille"
                value={settings.waistCm}
                step={0.5}
                decimals={1}
                max={PROFILE_RANGES.waist.max}
                onChange={(waistCm) => update({ waistCm: Math.max(PROFILE_RANGES.waist.min, waistCm) })}
              />
              <Stepper
                label="Tour de cou"
                unit="cm · tour de cou"
                value={settings.neckCm ?? 38}
                step={0.5}
                decimals={1}
                max={PROFILE_RANGES.neck.max}
                onChange={(neckCm) => update({ neckCm: Math.max(PROFILE_RANGES.neck.min, neckCm) })}
              />
              {settings.sex === 'female' && (
                <Stepper
                  label="Tour de hanches"
                  unit="cm · tour de hanches"
                  value={settings.hipCm ?? 95}
                  step={0.5}
                  decimals={1}
                  max={PROFILE_RANGES.hip.max}
                  onChange={(hipCm) => update({ hipCm: Math.max(PROFILE_RANGES.hip.min, hipCm) })}
                />
              )}
            </div>
          )}
        </div>
        <p className="section-note">
          Le poids de corps sert à la charge effective des exercices au poids du corps (poids du corps + lest). L'objectif s'affiche en
          pointillés verts dans Progression.
        </p>
      </div>

      <div className="section">
        <h2 className="section-title">Minuteurs de repos</h2>
        <div className="panel">
          {/* V13 : repos par défaut selon le type d'exercice (un réglage par exercice reste prioritaire). */}
          <div className="panel-pad">
            <p className="rest-kind">Isolation <span className="muted">(élévations, curls, extensions…)</span></p>
            <div className="segmented" role="group" aria-label="Repos par défaut des exercices d'isolation">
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
            <p className="rest-kind">Polyarticulaire <span className="muted">(squat, développés, tirages…)</span></p>
            <div className="segmented" role="group" aria-label="Repos par défaut des exercices polyarticulaires">
              {COMPOUND_REST_OPTIONS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  className="segment num"
                  aria-pressed={settings.restCompoundSec === sec}
                  onClick={() => update({ restCompoundSec: sec })}
                >
                  {formatDuration(sec)}
                </button>
              ))}
            </div>
          </div>
          <ul className="list list--bordered">
            <li>
              <button type="button" role="switch" aria-checked={settings.autoRest} className="list-row" onClick={() => update({ autoRest: !settings.autoRest })}>
                <span className="list-row-main">
                  <span className="list-row-title">Déclenchement auto du repos</span>
                  <span className="list-row-sub">Le repos démarre dès qu’une série est cochée (circuits : en fin de tour)</span>
                </span>
                <span className="switch" aria-hidden="true" />
              </button>
            </li>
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
        <h2 className="section-title">Sauvegarde & transfert</h2>
        <ul className="panel list">
          <li className="list-row list-row--static">
            <span className="list-row-main">
              <span className="list-row-title">
                Dernière sauvegarde
                {backup.overdue && <span className="backup-dot" role="img" aria-label={`Aucune sauvegarde depuis plus de ${BACKUP_REMINDER_DAYS} jours`} />}
              </span>
              <span className={`list-row-sub${backup.overdue ? ' backup-overdue' : ''}`}>
                {settings.lastBackupAt === null
                  ? 'Aucune sauvegarde exportée'
                  : `${longDate.format(settings.lastBackupAt)}${backup.daysSince === 0 ? " (aujourd'hui)" : ` (il y a ${backup.daysSince} j)`}`}
              </span>
            </span>
          </li>
          {shareSupported && (
            <li>
              <button
                type="button"
                role="switch"
                aria-checked={shareExports}
                className="list-row"
                onClick={() => {
                  writeSharePreference(!shareExports);
                  setShareExports(!shareExports);
                }}
              >
                <span className="list-row-main">
                  <span className="list-row-title">Partager les exports</span>
                  <span className="list-row-sub">Drive, WhatsApp, e-mail… · sinon téléchargement</span>
                </span>
                <span className="switch" aria-hidden="true" />
              </button>
            </li>
          )}
          <li>
            <button type="button" className="list-row" onClick={() => void handleExport()}>
              <Download size={20} className="accent" aria-hidden="true" />
              <span className="list-row-main">
                <span className="list-row-title">Sauvegarde complète (JSON)</span>
                <span className="list-row-sub">Toutes les données, avec somme de contrôle</span>
              </span>
            </button>
          </li>
          <li>
            <button type="button" className="list-row" onClick={() => void handleSetsCsv()}>
              <FileSpreadsheet size={20} className="accent" aria-hidden="true" />
              <span className="list-row-main">
                <span className="list-row-title">Séances (CSV)</span>
                <span className="list-row-sub">Une ligne par série, pour Excel ou Google Sheets</span>
              </span>
            </button>
          </li>
          <li>
            <button type="button" className="list-row" onClick={() => void handleBodyweightCsv()}>
              <FileSpreadsheet size={20} className="accent" aria-hidden="true" />
              <span className="list-row-main">
                <span className="list-row-title">Biométrie (CSV)</span>
                <span className="list-row-sub">Poids de corps et moyenne sur 7 jours</span>
              </span>
            </button>
          </li>
          <li>
            <button type="button" className="list-row" onClick={() => void handleReportPdf()}>
              <FileText size={20} className="accent" aria-hidden="true" />
              <span className="list-row-main">
                <span className="list-row-title">Bilan complet (PDF)</span>
                <span className="list-row-sub">Biométrie, records et séances détaillées · réimportable</span>
              </span>
            </button>
          </li>
          <li>
            <button type="button" className="list-row" onClick={() => fileInput.current?.click()}>
              <Upload size={20} className="accent" aria-hidden="true" />
              <span className="list-row-main">
                <span className="list-row-title">{importing ? 'Analyse en cours…' : 'Importer (JSON, CSV ou PDF)'}</span>
                <span className="list-row-sub">Sauvegarde TrackLab : remplace tout · autres fichiers : séances, pesées et exercices ajoutés, sans doublon</span>
              </span>
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".json,.csv,.pdf,application/json,text/csv,application/pdf"
              multiple
              hidden
              onChange={(e) => void handleFile(e)}
            />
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

        {report && (
          <div className={`panel panel-pad import-report${report.ok ? '' : ' import-report--empty'}`} role="status">
            <div className="import-report-head">
              <p className="import-report-title">{report.ok ? 'Import terminé' : 'Rien à importer'}</p>
              <button type="button" className="icon-btn icon-btn--plain" onClick={() => setReport(null)} aria-label="Fermer le rapport d'import">
                <X size={20} />
              </button>
            </div>
            <p className="import-report-totals num">{report.totals}</p>
            <ul className="import-report-files">
              {report.files.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
        )}

        {message && (
          <p className={message.kind === 'error' ? 'section-note error' : 'section-note'} role="status">
            {message.text}
          </p>
        )}
        {backup.overdue && !message && (
          <p className="section-note backup-overdue" role="note">
            {settings.lastBackupAt === null
              ? 'Pensez à exporter une sauvegarde : vos données ne sont que sur cet appareil.'
              : `Aucune sauvegarde depuis plus de ${BACKUP_REMINDER_DAYS} jours.`}
          </p>
        )}
      </div>

        </>
      )}

      {tab === 'system' && (
        <>
      <GeminiSection />
      <MapSection />

      <div className="section">
        <h2 className="section-title">À propos & mises à jour</h2>
        <ul className="panel list">
          <li className="list-row list-row--static">
            <span className="list-row-main">
              <span className="list-row-title">Version</span>
            </span>
            <span className="list-row-value num">v{version}</span>
          </li>
          <li className="list-row--static update-check">
            <UpdateCheckButton />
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
      <div className="section">
        <h2 className="section-title">Hors ligne & stockage</h2>
        <ul className="panel list">
          <li className="list-row list-row--static">
            <span className={`status-dot status-dot--${pwa}`} aria-hidden="true" />
            <span className="list-row-main">
              <span className="list-row-title">{PWA_LABELS[pwa].title}</span>
              <span className="list-row-sub">{PWA_LABELS[pwa].sub}</span>
            </span>
            {pwa === 'update-available' && (
              <button type="button" className="btn btn-primary btn-compact" onClick={() => void applyPwaUpdate()}>
                <RefreshCw size={16} aria-hidden="true" />
                Recharger
              </button>
            )}
          </li>
          <li className="list-row list-row--static">
            <span className="list-row-main">
              <span className="list-row-title">Espace utilisé</span>
              <span className="list-row-sub">IndexedDB et cache de l'app, sur cet appareil</span>
            </span>
            <span className="list-row-value num">{storage ? formatBytes(storage.usage) : '—'}</span>
          </li>
          <li className="list-row list-row--static">
            <span className="list-row-main">
              <span className="list-row-title">Données enregistrées</span>
              <span className="list-row-sub num">
                {stats
                  ? `${stats.bodyMetrics} mesure${stats.bodyMetrics > 1 ? 's' : ''} · ${stats.templates} modèles · ${stats.exercises} exercices`
                  : '—'}
              </span>
            </span>
            <span className="list-row-value num">
              {stats ? `${stats.workouts} séance${stats.workouts > 1 ? 's' : ''} · ${stats.completedSets} série${stats.completedSets > 1 ? 's' : ''}` : '—'}
            </span>
          </li>
        </ul>
      </div>

        </>
      )}
    </section>
  );
}
