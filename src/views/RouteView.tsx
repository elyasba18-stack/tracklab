import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Eraser, LocateFixed, MoonStar, Pause, Play, Save, Square, Trash2, Undo2, X } from 'lucide-react';
import { deleteRoute, deleteRun, getRoutes, getWorkout, saveRoute, saveRun, setWorkoutRpe } from '../db/database';
import type { SavedRoute } from '../types/workout';
import { DarkMap, type ColoredSegment } from '../components/DarkMap';
import { PocketMode } from '../components/PocketMode';
import { SpeedChart } from '../components/SpeedChart';
import { useTwoStepConfirm } from '../components/SetLoggerRow';
import { formatPace, formatRouteDistance, GPS_LOCK_ACCURACY_M, gpsStatus, paceSecondsPerKm, pathDistance, shouldAcceptFix, speedKmh } from '../utils/geo';
import { analyzeTrack, BAND_COLORS, BAND_LABELS, type SpeedBand } from '../utils/telemetry';
import { formatDuration } from '../utils/metrics';
import { readLastPosition, rememberPosition } from '../lastPosition';
import { finishRun, pauseRun, resetRun, resumeRun, runElapsedSec, startRun, useRun } from '../runTracker';

/**
 * Onglet Parcours (V8, V8.1) : carte sombre centrée sur l'utilisateur, tracé manuel de
 * boucles, course suivie au GPS (écran maintenu allumé, Mode Poche) et synthèse
 * télémétrique (vitesse moyenne / de pointe, tracé coloré, graphique vitesse / temps).
 * Positions et tracés restent sur l'appareil ; seules les tuiles de carte sont téléchargées.
 */

type Mode = 'draw' | 'run';
const RPE_SCALE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const BANDS: readonly SpeedBand[] = ['fast', 'medium', 'slow'];
const shortDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const kmh = (v: number) => v.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function useTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

function RouteRow({ route, selected, onSelect }: { route: SavedRoute; selected: boolean; onSelect: () => void }) {
  const confirm = useTwoStepConfirm();
  return (
    <li className="template-row">
      <button type="button" className="list-row" aria-pressed={selected} onClick={onSelect}>
        <span className="list-row-main">
          <span className="list-row-title">{route.name}</span>
          <span className="list-row-sub num">
            {formatRouteDistance(route.distanceMeters)}
            {route.durationSec ? ` · ${formatDuration(route.durationSec)} · ${formatPace(paceSecondsPerKm(route.distanceMeters, route.durationSec))}/km` : ''}
            {` · ${shortDate.format(route.createdAt)}`}
            {route.kind === 'recorded' ? ' · GPS' : ''}
          </span>
        </span>
      </button>
      <button
        type="button"
        className={`icon-btn ${confirm.armed ? 'icon-btn--danger' : 'icon-btn--plain'}`}
        onClick={() => confirm.trigger(() => void (route.kind === 'recorded' ? deleteRun(route.id) : deleteRoute(route.id)))}
        aria-label={confirm.armed ? 'Confirmer la suppression' : `Supprimer le parcours ${route.name}`}
      >
        <Trash2 size={18} />
      </button>
    </li>
  );
}

/** Synthèse d'une course enregistrée : chiffres clés, légende du tracé, vitesse / temps, RPE. */
function RunSummaryPanel({ route, onClose, onDeleted }: { route: SavedRoute; onClose: () => void; onDeleted: () => void }) {
  const analysis = useMemo(() => (route.track ? analyzeTrack(route.track, route.durationSec) : null), [route.track, route.durationSec]);
  const workout = useLiveQuery(async () => (route.workoutId ? getWorkout(route.workoutId) : undefined), [route.workoutId]);
  const deleteConfirm = useTwoStepConfirm();
  const duration = route.durationSec ?? analysis?.durationSec ?? 0;
  const avg = analysis?.avgSpeedKmh ?? speedKmh(route.distanceMeters, duration);

  const stats = [
    { label: 'Distance', value: formatRouteDistance(route.distanceMeters) },
    { label: 'Durée', value: formatDuration(duration) },
    { label: 'Allure moy. /km', value: formatPace(paceSecondsPerKm(route.distanceMeters, duration)) },
    { label: 'Vitesse moy.', value: `${kmh(avg)} km/h` },
    { label: 'Vitesse de pointe', value: analysis ? `${kmh(analysis.maxSpeedKmh)} km/h` : '—' },
    { label: 'Ralentissements', value: analysis ? String(analysis.slowdowns.length) : '—' },
  ];

  return (
    <div className="panel panel-pad route-panel">
      <div className="summary-head">
        <span className="list-row-main">
          <span className="copilot-title">{route.name}</span>
          <span className="muted num">{shortDate.format(route.createdAt)} · enregistrée dans le Carnet</span>
        </span>
        <button type="button" className="icon-btn icon-btn--plain" onClick={onClose} aria-label="Fermer la synthèse">
          <X size={20} />
        </button>
      </div>

      <div className="run-stats run-stats--summary">
        {stats.map((s) => (
          <div key={s.label}>
            <span className="run-value num">{s.value}</span>
            <span className="run-label">{s.label}</span>
          </div>
        ))}
      </div>

      {analysis ? (
        <>
          <ul className="band-legend" aria-label="Couleurs du tracé">
            {BANDS.map((band) => (
              <li key={band}>
                <span className={`band-swatch band-swatch--${band}`} aria-hidden="true" />
                {BAND_LABELS[band]}
              </li>
            ))}
          </ul>
          <SpeedChart analysis={analysis} />
        </>
      ) : (
        <p className="section-note">Le détail de la vitesse est disponible pour les courses enregistrées depuis la v8.1.</p>
      )}

      {workout && (
        <div className="finish-panel">
          <p className="copilot-title">Effort de la course (facultatif)</p>
          <p className="section-note">1 = très facile · 10 = effort max</p>
          <div className="rpe-scale" role="group" aria-label="Effort de la course, de 1 (très facile) à 10 (effort max)">
            {RPE_SCALE.map((v) => (
              <button
                key={v}
                type="button"
                className="segment num"
                aria-pressed={workout.sessionRpe === v}
                onClick={() => void setWorkoutRpe(workout.id, workout.sessionRpe === v ? null : v)}
              >
                {v}
              </button>
            ))}
          </div>
        </div>
      )}

      <button
        type="button"
        className={`btn btn-block ${deleteConfirm.armed ? 'btn-danger-solid' : 'btn-ghost'}`}
        onClick={() =>
          deleteConfirm.trigger(() => {
            void deleteRun(route.id).then(onDeleted);
          })
        }
      >
        <Trash2 size={18} aria-hidden="true" />
        {deleteConfirm.armed ? 'Confirmer la suppression' : 'Supprimer cette course'}
      </button>
    </div>
  );
}

export function RouteView() {
  const run = useRun();
  const running = run.phase === 'running' || run.phase === 'paused';
  const [mode, setMode] = useState<Mode>(running ? 'run' : 'draw');
  const routes = useLiveQuery(getRoutes, []);

  // Position de l'utilisateur et centrage
  const [fix, setFix] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [watchKey, setWatchKey] = useState(0);
  const [centerOn, setCenterOn] = useState<readonly [number, number] | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // Tracé manuel
  const [points, setPoints] = useState<Array<[number, number]>>([]);
  const [shownRoute, setShownRoute] = useState<SavedRoute | null>(null);
  const [name, setName] = useState('');
  const clearConfirm = useTwoStepConfirm();
  const drawnDistance = useMemo(() => pathDistance(points), [points]);

  // Course
  const now = useTick(run.phase === 'running');
  const elapsed = runElapsedSec(run, now);
  const [bannerHidden, setBannerHidden] = useState(false);
  const [pocket, setPocket] = useState(false);
  const [summaryId, setSummaryId] = useState<string | null>(null);
  const summaryRoute = summaryId ? (routes?.find((r) => r.id === summaryId) ?? null) : null;
  const trackPath = useMemo(() => run.points.map((p) => [p.lat, p.lng] as [number, number]), [run.points]);
  const summarySegments = useMemo<ColoredSegment[] | null>(() => {
    if (!summaryRoute?.track) return null;
    return analyzeTrack(summaryRoute.track, summaryRoute.durationSec).segments.map((s) => ({ from: s.from, to: s.to, color: BAND_COLORS[s.band] }));
  }, [summaryRoute]);

  /*
   * Fix GPS haute fidélité (V8.2.1) : flux `watchPosition` tant que l'onglet est ouvert
   * (hors course, où le suivi de course prend le relais). Un fix Wi-Fi / antenne imprécis
   * n'écrase jamais une meilleure position ; seul un fix ≤ 50 m devient la position par défaut.
   */
  const bestAccuracy = useRef<number | null>(null);
  const centeredLocked = useRef(false);
  useEffect(() => {
    if (running) return;
    if (!('geolocation' in navigator)) {
      setMessage({ kind: 'error', text: 'Ce navigateur ne donne pas accès à la localisation.' });
      return;
    }
    let first = true;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        const { latitude: lat, longitude: lng, accuracy } = p.coords;
        if (!shouldAcceptFix(bestAccuracy.current, accuracy)) return;
        bestAccuracy.current = bestAccuracy.current === null ? accuracy : Math.min(bestAccuracy.current, accuracy);
        setFix({ lat, lng, accuracy });
        setMessage((m) => (m?.kind === 'error' ? null : m));
        if (accuracy <= GPS_LOCK_ACCURACY_M) {
          // Premier fix satellite : on centre une fois, puis la carte reste libre.
          rememberPosition(lat, lng, accuracy, !centeredLocked.current);
          if (!centeredLocked.current) {
            centeredLocked.current = true;
            setCenterOn([lat, lng]);
          }
        } else if (first && !readLastPosition()) {
          setCenterOn([lat, lng]); // aucune position connue : on montre la zone approximative
        }
        first = false;
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) {
          setMessage({ kind: 'error', text: 'Localisation refusée : autorisez-la pour TrackLab dans Chrome pour centrer la carte sur vous.' });
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [running, watchKey]);

  /** « Me recentrer » : sur la course en cours, sinon sur le meilleur fix ; relance la recherche au besoin. */
  function recenter() {
    setMessage(null);
    if (running && run.lastFix) setCenterOn([run.lastFix.lat, run.lastFix.lng]);
    else if (fix) setCenterOn([fix.lat, fix.lng]);
    else {
      setWatchKey((k) => k + 1);
      setMessage({ kind: 'ok', text: 'Recherche du signal GPS… restez à découvert quelques secondes.' });
    }
  }

  async function saveDrawn() {
    try {
      const route = await saveRoute(name.trim() || `Parcours ${formatRouteDistance(drawnDistance)}`, points);
      setMessage({ kind: 'ok', text: `« ${route.name} » enregistré (${formatRouteDistance(route.distanceMeters)}).` });
      setPoints([]);
      setName('');
      setShownRoute(route);
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Parcours non enregistré.' });
    }
  }

  function start() {
    setMessage(null);
    setSummaryId(null);
    setBannerHidden(false);
    startRun();
  }

  /** Arrêt : le tracé complet est enregistré tout de suite (Carnet + parcours), puis la synthèse s'affiche. */
  async function finish() {
    setPocket(false);
    const final = finishRun();
    if (!final || final.startedAt === null || final.endedAt === null) return;
    try {
      const { route } = await saveRun({
        startedAt: final.startedAt,
        endedAt: final.endedAt,
        durationSec: runElapsedSec(final),
        points: final.points,
        sessionRpe: null,
      });
      setSummaryId(route.id);
      setMessage(null);
    } catch (err) {
      setMessage({ kind: 'error', text: `${err instanceof Error ? err.message : 'Course non enregistrée.'} Rien n’a été enregistré.` });
    } finally {
      resetRun();
    }
  }

  let mapPath: ReadonlyArray<readonly [number, number]> = [];
  if (mode === 'run') mapPath = running ? trackPath : (summaryRoute?.points ?? []);
  else mapPath = shownRoute && points.length === 0 ? shownRoute.points : points;
  const showingSummary = mode === 'run' && !running && summaryRoute !== null;
  const here = fix ? ([fix.lat, fix.lng] as const) : null;
  const liveFix = running ? run.lastFix : fix;
  const mapPosition = running ? (run.lastFix ? ([run.lastFix.lat, run.lastFix.lng] as const) : null) : showingSummary ? null : here;
  const mapAccuracy = mapPosition ? (liveFix?.accuracy ?? null) : null;
  const gps = gpsStatus(fix?.accuracy ?? null);

  return (
    <section className="view">
      <header className="view-header">
        <h1 className="title">Parcours</h1>
      </header>

      <div className="segmented" role="group" aria-label="Mode">
        <button type="button" className="segment" aria-pressed={mode === 'draw'} onClick={() => setMode('draw')} disabled={running}>
          Tracer
        </button>
        <button type="button" className="segment" aria-pressed={mode === 'run'} onClick={() => setMode('run')}>
          Course GPS
        </button>
      </div>

      <div className="map-frame">
        <DarkMap
          ariaLabel={mode === 'draw' ? 'Carte : touchez pour poser des points de passage' : showingSummary ? 'Carte : tracé coloré selon la vitesse' : 'Carte de la course'}
          path={mapPath}
          segments={showingSummary ? summarySegments : null}
          showVertices={mode === 'draw' && points.length > 0}
          position={mapPosition}
          accuracy={mapAccuracy}
          follow={mode === 'run' && running}
          onTap={
            mode === 'draw'
              ? (p) => {
                  setShownRoute(null);
                  setPoints((list) => [...list, p]);
                }
              : undefined
          }
          fitKey={showingSummary ? summaryRoute?.id : shownRoute?.id}
          centerOn={centerOn}
        />
        {running && !bannerHidden && (
          <div className="gps-banner glass" role="status">
            <p className="gps-banner-text">Gardez votre écran allumé pour un suivi GPS continu (activez le Mode Poche dans votre poche).</p>
            {run.screenLock === 'unavailable' && <p className="gps-banner-note">Maintien de l’écran indisponible sur cet appareil : laissez-le allumé.</p>}
            <div className="gps-banner-actions">
              <button type="button" className="btn btn-primary btn-compact" onClick={() => setPocket(true)}>
                <MoonStar size={18} aria-hidden="true" /> Mode Poche
              </button>
              <button type="button" className="icon-btn icon-btn--plain" onClick={() => setBannerHidden(true)} aria-label="Masquer ce conseil">
                <X size={20} />
              </button>
            </div>
          </div>
        )}
        {!running && !showingSummary && (
          <span className={`gps-chip glass num${gps.locked ? ' gps-chip--locked' : ''}`} aria-label={`Précision : ${gps.text}`}>
            {gps.text}
          </span>
        )}
        <button type="button" className="map-locate glass" onClick={recenter} aria-label="Me recentrer">
          <LocateFixed size={20} />
        </button>
      </div>

      {mode === 'draw' && (
        <div className="panel panel-pad route-panel">
          <div className="route-distance">
            <span className="route-distance-value num">{formatRouteDistance(points.length > 0 ? drawnDistance : (shownRoute?.distanceMeters ?? 0))}</span>
            <span className="muted num">
              {points.length > 0
                ? `${points.length} point${points.length > 1 ? 's' : ''} · touchez la carte pour continuer`
                : shownRoute
                  ? shownRoute.name
                  : 'Touchez la carte pour poser le départ'}
            </span>
          </div>
          <div className="route-tools">
            <button type="button" className="btn btn-ghost btn-compact" onClick={() => setPoints((l) => l.slice(0, -1))} disabled={points.length === 0}>
              <Undo2 size={18} aria-hidden="true" /> Annuler dernier point
            </button>
            <button
              type="button"
              className={`btn btn-compact ${clearConfirm.armed ? 'btn-danger-solid' : 'btn-ghost'}`}
              onClick={() => clearConfirm.trigger(() => setPoints([]))}
              disabled={points.length === 0}
            >
              <Eraser size={18} aria-hidden="true" /> {clearConfirm.armed ? 'Confirmer' : 'Effacer'}
            </button>
          </div>
          {points.length >= 2 && (
            <div className="route-save">
              <input
                className="text-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={`Parcours ${formatRouteDistance(drawnDistance)}`}
                maxLength={60}
                aria-label="Nom du parcours"
              />
              <button type="button" className="btn btn-primary btn-block" onClick={() => void saveDrawn()}>
                <Save size={18} aria-hidden="true" /> Enregistrer le parcours
              </button>
            </div>
          )}
        </div>
      )}

      {mode === 'run' && showingSummary && summaryRoute && (
        <RunSummaryPanel
          route={summaryRoute}
          onClose={() => setSummaryId(null)}
          onDeleted={() => {
            setSummaryId(null);
            setMessage({ kind: 'ok', text: 'Course supprimée du Carnet et de vos parcours.' });
          }}
        />
      )}

      {mode === 'run' && !showingSummary && (
        <div className="panel panel-pad route-panel">
          <div className="run-stats">
            <div>
              <span className="run-value num">{formatRouteDistance(run.distanceMeters)}</span>
              <span className="run-label">Distance</span>
            </div>
            <div>
              <span className="run-value num">{formatDuration(elapsed)}</span>
              <span className="run-label">Chrono</span>
            </div>
            <div>
              <span className="run-value num">{formatPace(paceSecondsPerKm(run.distanceMeters, elapsed))}</span>
              <span className="run-label">Allure /km</span>
            </div>
            <div>
              <span className="run-value num">{kmh(speedKmh(run.distanceMeters, elapsed))}</span>
              <span className="run-label">km/h</span>
            </div>
          </div>
          {run.lastFix && running && (
            <p className="section-note num">
              Précision GPS : ± {Math.round(run.lastFix.accuracy)} m{run.screenLock === 'on' ? ' · écran maintenu allumé' : ''}
            </p>
          )}

          {run.phase === 'idle' && (
            <button type="button" className="btn btn-primary btn-block" onClick={start}>
              <Play size={20} aria-hidden="true" /> Démarrer la course
            </button>
          )}
          {running && (
            <>
              <div className="button-row">
                {run.phase === 'running' ? (
                  <button type="button" className="btn btn-ghost" onClick={pauseRun}>
                    <Pause size={18} aria-hidden="true" /> Pause
                  </button>
                ) : (
                  <button type="button" className="btn btn-ghost" onClick={resumeRun}>
                    <Play size={18} aria-hidden="true" /> Reprendre
                  </button>
                )}
                <button type="button" className="btn btn-warn" onClick={() => void finish()}>
                  <Square size={16} aria-hidden="true" /> Terminer
                </button>
              </div>
              <button type="button" className="btn btn-ghost btn-block" onClick={() => setPocket(true)}>
                <MoonStar size={18} aria-hidden="true" /> Mode Poche
              </button>
            </>
          )}
          {run.error && (
            <p className="section-note error" role="alert">
              {run.error}
            </p>
          )}
        </div>
      )}

      {mode === 'run' && showingSummary && (
        <button type="button" className="btn btn-primary btn-block" onClick={start}>
          <Play size={20} aria-hidden="true" /> Démarrer une nouvelle course
        </button>
      )}

      {message && (
        <p className={`section-note${message.kind === 'error' ? ' error' : ' copilot-feedback'}`} role="status">
          {message.text}
        </p>
      )}

      <div className="section">
        <h2 className="section-title">Mes parcours</h2>
        {routes && routes.length === 0 ? (
          <div className="panel empty">
            <p className="muted">Tracez une boucle ou enregistrez une course : elle apparaîtra ici.</p>
          </div>
        ) : (
          <ul className="panel list">
            {(routes ?? []).map((route) => (
              <RouteRow
                key={route.id}
                route={route}
                selected={shownRoute?.id === route.id || summaryId === route.id}
                onSelect={() => {
                  if (running) return; // la course en cours garde la carte
                  setPoints([]);
                  if (route.kind === 'recorded') {
                    setMode('run');
                    setShownRoute(null);
                    setSummaryId(route.id);
                  } else {
                    setMode('draw');
                    setShownRoute(route);
                  }
                }}
              />
            ))}
          </ul>
        )}
        <p className="section-note">Carte © OpenStreetMap contributors. Les tuiles déjà vues restent disponibles hors ligne.</p>
      </div>

      {pocket && running && (
        <PocketMode chrono={formatDuration(elapsed)} distance={formatRouteDistance(run.distanceMeters)} onExit={() => setPocket(false)} />
      )}
    </section>
  );
}
