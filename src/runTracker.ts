import { useSyncExternalStore } from 'react';
import { acceptTrackPoint, haversineMeters, type TrackPoint } from './utils/geo';

/**
 * Suivi GPS d'une course (V8). Hors de React : la course continue quand on change
 * d'onglet. Position lue avec `watchPosition`, écran maintenu allumé (Wake Lock,
 * ré-acquis au retour au premier plan). Aucune donnée ne quitte l'appareil.
 *
 * Limite des navigateurs : si l'app passe en arrière-plan (écran verrouillé, autre app),
 * le GPS peut être suspendu ; le Wake Lock évite justement le verrouillage.
 */

export type RunPhase = 'idle' | 'running' | 'paused' | 'finished';

export interface RunState {
  phase: RunPhase;
  startedAt: number | null;
  endedAt: number | null;
  /** Temps cumulé en pause (ms). */
  pausedMs: number;
  pausedAt: number | null;
  points: TrackPoint[];
  distanceMeters: number;
  /** Dernière position reçue (même si écartée par le filtre). */
  lastFix: TrackPoint | null;
  error: string | null;
}

const INITIAL: RunState = {
  phase: 'idle',
  startedAt: null,
  endedAt: null,
  pausedMs: 0,
  pausedAt: null,
  points: [],
  distanceMeters: 0,
  lastFix: null,
  error: null,
};

let state: RunState = INITIAL;
let watchId: number | null = null;
let wakeLock: WakeLockSentinel | null = null;
const listeners = new Set<() => void>();

function set(next: Partial<RunState>): void {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

async function acquireWakeLock(): Promise<void> {
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible' || (wakeLock && !wakeLock.released)) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
  } catch {
    wakeLock = null; // refusé (économie d'énergie) : la course continue
  }
}

function onVisibility(): void {
  if (document.visibilityState === 'visible' && (state.phase === 'running' || state.phase === 'paused')) void acquireWakeLock();
}

function onPosition(position: GeolocationPosition): void {
  const point: TrackPoint = {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    t: position.timestamp || Date.now(),
    accuracy: position.coords.accuracy,
  };
  if (state.phase !== 'running') {
    set({ lastFix: point });
    return;
  }
  const previous = state.points[state.points.length - 1] ?? null;
  if (!acceptTrackPoint(previous, point)) {
    set({ lastFix: point });
    return;
  }
  const step = previous ? haversineMeters([previous.lat, previous.lng], [point.lat, point.lng]) : 0;
  set({ lastFix: point, points: [...state.points, point], distanceMeters: state.distanceMeters + step, error: null });
}

function onError(error: GeolocationPositionError): void {
  const message =
    error.code === error.PERMISSION_DENIED
      ? 'Localisation refusée : autorisez-la pour TrackLab dans Chrome (icône à gauche de l’adresse).'
      : error.code === error.TIMEOUT
        ? 'Signal GPS faible : restez à découvert quelques secondes.'
        : 'Position indisponible.';
  set({ error: message });
}

export function startRun(): void {
  if (!('geolocation' in navigator)) {
    set({ error: 'Ce navigateur ne donne pas accès au GPS.' });
    return;
  }
  stopWatching();
  state = { ...INITIAL, phase: 'running', startedAt: Date.now() };
  listeners.forEach((l) => l());
  watchId = navigator.geolocation.watchPosition(onPosition, onError, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20_000 });
  document.addEventListener('visibilitychange', onVisibility);
  void acquireWakeLock();
}

export function pauseRun(): void {
  if (state.phase === 'running') set({ phase: 'paused', pausedAt: Date.now() });
}

export function resumeRun(): void {
  if (state.phase !== 'paused' || state.pausedAt === null) return;
  // La reprise repart de la position actuelle : le trajet fait en pause n'est pas compté.
  const last = state.points[state.points.length - 1];
  set({
    phase: 'running',
    pausedMs: state.pausedMs + (Date.now() - state.pausedAt),
    pausedAt: null,
    points: last ? [...state.points, { ...last, t: Date.now() }] : state.points,
  });
}

function stopWatching(): void {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  document.removeEventListener('visibilitychange', onVisibility);
  void wakeLock?.release();
  wakeLock = null;
}

export function finishRun(): void {
  if (state.phase !== 'running' && state.phase !== 'paused') return;
  const now = Date.now();
  stopWatching();
  set({
    phase: 'finished',
    endedAt: now,
    pausedMs: state.pausedAt !== null ? state.pausedMs + (now - state.pausedAt) : state.pausedMs,
    pausedAt: null,
  });
}

export function resetRun(): void {
  stopWatching();
  state = INITIAL;
  listeners.forEach((l) => l());
}

/** Temps de course (pauses exclues), en secondes. */
export function runElapsedSec(s: RunState, now: number = Date.now()): number {
  if (s.startedAt === null) return 0;
  const end = s.endedAt ?? (s.pausedAt ?? now);
  return Math.max(0, (end - s.startedAt - s.pausedMs) / 1000);
}

export function useRun(): RunState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}
