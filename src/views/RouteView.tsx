import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Eraser, LocateFixed, Pause, Play, Save, Square, Trash2, Undo2 } from 'lucide-react';
import { deleteRoute, getRoutes, saveRoute, saveRun } from '../db/database';
import type { SavedRoute } from '../types/workout';
import { DarkMap } from '../components/DarkMap';
import { useTwoStepConfirm } from '../components/SetLoggerRow';
import { formatPace, formatRouteDistance, paceSecondsPerKm, pathDistance, speedKmh } from '../utils/geo';
import { formatDuration } from '../utils/metrics';
import { finishRun, pauseRun, resetRun, resumeRun, runElapsedSec, startRun, useRun } from '../runTracker';

/**
 * Onglet Parcours (V8) : carte sombre, tracé manuel de boucles et course suivie au GPS.
 * Positions et tracés restent sur l'appareil ; seules les tuiles de carte sont téléchargées.
 */

type Mode = 'draw' | 'run';
const RPE_SCALE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const shortDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });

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
        onClick={() => confirm.trigger(() => void deleteRoute(route.id))}
        aria-label={confirm.armed ? 'Confirmer la suppression' : `Supprimer le parcours ${route.name}`}
      >
        <Trash2 size={18} />
      </button>
    </li>
  );
}

export function RouteView() {
  const run = useRun();
  const running = run.phase === 'running' || run.phase === 'paused';
  const [mode, setMode] = useState<Mode>(running || run.phase === 'finished' ? 'run' : 'draw');
  const routes = useLiveQuery(getRoutes, []);

  // Tracé manuel
  const [points, setPoints] = useState<Array<[number, number]>>([]);
  const [shownRoute, setShownRoute] = useState<SavedRoute | null>(null);
  const [name, setName] = useState('');
  const [centerOn, setCenterOn] = useState<readonly [number, number] | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const clearConfirm = useTwoStepConfirm();
  const drawnDistance = useMemo(() => pathDistance(points), [points]);

  // Course
  const now = useTick(run.phase === 'running');
  const elapsed = runElapsedSec(run, now);
  const [rpe, setRpe] = useState<number | null>(null);
  const abandonConfirm = useTwoStepConfirm();
  const trackPath = useMemo(() => run.points.map((p) => [p.lat, p.lng] as [number, number]), [run.points]);
  const position = run.lastFix ? ([run.lastFix.lat, run.lastFix.lng] as const) : null;

  function locate() {
    setMessage(null);
    if (!('geolocation' in navigator)) {
      setMessage({ kind: 'error', text: 'Ce navigateur ne donne pas accès à la localisation.' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => setCenterOn([p.coords.latitude, p.coords.longitude]),
      () => setMessage({ kind: 'error', text: 'Localisation indisponible ou refusée.' }),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
    );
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

  async function saveFinishedRun() {
    if (run.startedAt === null || run.endedAt === null) return;
    try {
      const { route } = await saveRun({ startedAt: run.startedAt, endedAt: run.endedAt, durationSec: elapsed, points: run.points, sessionRpe: rpe });
      setMessage({ kind: 'ok', text: `Course enregistrée dans le Carnet : ${route.name}.` });
      setRpe(null);
      resetRun();
    } catch (err) {
      setMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Course non enregistrée.' });
    }
  }

  const mapPath = mode === 'run' ? trackPath : shownRoute && points.length === 0 ? shownRoute.points : points;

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
          ariaLabel={mode === 'draw' ? 'Carte : touchez pour poser des points de passage' : 'Carte de la course'}
          path={mapPath}
          showVertices={mode === 'draw' && points.length > 0}
          position={mode === 'run' ? position : null}
          follow={mode === 'run' && running}
          onTap={mode === 'draw' ? (p) => {
            setShownRoute(null);
            setPoints((list) => [...list, p]);
          } : undefined}
          fitKey={shownRoute?.id}
          centerOn={centerOn}
        />
        <button type="button" className="map-locate glass" onClick={locate} aria-label="Me localiser">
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

      {mode === 'run' && (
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
              <span className="run-value num">{speedKmh(run.distanceMeters, elapsed).toFixed(1).replace('.', ',')}</span>
              <span className="run-label">km/h</span>
            </div>
          </div>
          {run.lastFix && running && (
            <p className="section-note num">Précision GPS : ± {Math.round(run.lastFix.accuracy)} m · écran maintenu allumé</p>
          )}

          {run.phase === 'idle' && (
            <button type="button" className="btn btn-primary btn-block" onClick={() => {
              setMessage(null);
              startRun();
            }}>
              <Play size={20} aria-hidden="true" /> Démarrer la course
            </button>
          )}
          {running && (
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
              <button type="button" className="btn btn-warn" onClick={finishRun}>
                <Square size={16} aria-hidden="true" /> Terminer
              </button>
            </div>
          )}
          {run.phase === 'finished' && (
            <div className="finish-panel">
              <p className="copilot-title">Sensation globale (facultatif)</p>
              <div className="rpe-scale" role="group" aria-label="Sensation globale de 1 à 10">
                {RPE_SCALE.map((v) => (
                  <button key={v} type="button" className="segment num" aria-pressed={rpe === v} onClick={() => setRpe(rpe === v ? null : v)}>
                    {v}
                  </button>
                ))}
              </div>
              <button type="button" className="btn btn-primary btn-block" onClick={() => void saveFinishedRun()}>
                <Save size={18} aria-hidden="true" /> Enregistrer dans le Carnet
              </button>
              <button
                type="button"
                className={`btn btn-block ${abandonConfirm.armed ? 'btn-danger-solid' : 'btn-ghost'}`}
                onClick={() => abandonConfirm.trigger(resetRun)}
              >
                {abandonConfirm.armed ? 'Confirmer l’abandon' : 'Ne pas enregistrer'}
              </button>
            </div>
          )}
          {run.error && <p className="section-note error" role="alert">{run.error}</p>}
        </div>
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
                selected={shownRoute?.id === route.id}
                onSelect={() => {
                  setMode('draw');
                  setPoints([]);
                  setShownRoute(route);
                }}
              />
            ))}
          </ul>
        )}
        <p className="section-note">Carte © OpenStreetMap, © CARTO. Les tuiles déjà vues restent disponibles hors ligne.</p>
      </div>
    </section>
  );
}
