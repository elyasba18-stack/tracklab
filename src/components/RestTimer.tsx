import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { formatDuration } from '../utils/metrics';

/**
 * Minuteur de repos persistant : l'échéance est stockée (localStorage), il survit
 * donc aux changements d'onglet, au rechargement et à la mise en veille de l'écran.
 * Fin de repos : vibration + bip Web Audio (selon les réglages).
 */

const STORAGE_KEY = 'tracklab.rest';
const CHANGE_EVENT = 'tracklab:rest-change';
const DONE_DISPLAY_MS = 4000;
/** Vibration courte à 00:00 (V10.1). */
export const REST_DONE_VIBRATION = 120;

interface RestState {
  endsAt: number;
  total: number;
}

let audioCtx: AudioContext | null = null;

/** À appeler pendant un geste utilisateur, sinon le navigateur bloque l'audio. */
function primeAudio(): void {
  try {
    audioCtx ??= new AudioContext();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
  } catch {
    audioCtx = null;
  }
}

function beep(): void {
  if (!audioCtx) return;
  const start = audioCtx.currentTime;
  // Bip discret (V10.1) : deux notes brèves et douces.
  for (const offset of [0, 0.18]) {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, start + offset);
    gain.gain.exponentialRampToValueAtTime(0.18, start + offset + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.16);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(start + offset);
    osc.stop(start + offset + 0.18);
  }
}

function readState(): RestState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'endsAt' in parsed &&
      'total' in parsed &&
      typeof parsed.endsAt === 'number' &&
      typeof parsed.total === 'number'
    ) {
      return { endsAt: parsed.endsAt, total: parsed.total };
    }
  } catch {
    /* état illisible : on repart de zéro */
  }
  return null;
}

function writeState(state: RestState | null): void {
  if (state) localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  else localStorage.removeItem(STORAGE_KEY);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function startRestTimer(seconds: number): void {
  primeAudio();
  writeState({ endsAt: Date.now() + seconds * 1000, total: seconds });
}

export function stopRestTimer(): void {
  writeState(null);
}

interface RestTimerProps {
  vibration: boolean;
  sound: boolean;
}

export function RestTimer({ vibration, sound }: RestTimerProps) {
  const [state, setState] = useState<RestState | null>(readState);
  const [now, setNow] = useState(() => Date.now());
  const alertedFor = useRef<number | null>(null);

  useEffect(() => {
    const sync = () => setState(readState());
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  useEffect(() => {
    if (!state) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [state]);

  const remainingMs = state ? state.endsAt - now : 0;
  const done = state !== null && remainingMs <= 0;
  const endsAt = state?.endsAt ?? null;

  useEffect(() => {
    if (!done || endsAt === null) return;
    if (alertedFor.current !== endsAt) {
      alertedFor.current = endsAt;
      // Pas d'alerte si l'échéance est passée depuis longtemps (ex. rechargement tardif).
      if (Date.now() - endsAt < DONE_DISPLAY_MS) {
        if (vibration && 'vibrate' in navigator) navigator.vibrate(REST_DONE_VIBRATION);
        if (sound) beep();
      }
    }
    const t = window.setTimeout(stopRestTimer, Math.max(0, endsAt + DONE_DISPLAY_MS - Date.now()));
    return () => window.clearTimeout(t);
  }, [done, endsAt, vibration, sound]);

  if (!state) return null;

  const adjust = (deltaSec: number) => {
    const next = state.endsAt + deltaSec * 1000;
    if (next <= Date.now()) stopRestTimer();
    else writeState({ endsAt: next, total: Math.max(1, state.total + deltaSec) });
  };

  const progress = done ? 0 : Math.min(1, remainingMs / (state.total * 1000));

  return (
    <aside className={`rest-timer glass${done ? ' rest-timer--done' : ''}`} aria-live="polite">
      <div className="rest-main">
        <span className="rest-label">{done ? 'Repos terminé' : 'Repos'}</span>
        <span className="rest-time num">{done ? 'Go' : formatDuration(Math.ceil(remainingMs / 1000))}</span>
      </div>
      {!done && (
        <>
          <button type="button" className="icon-btn num rest-adjust" onClick={() => adjust(-15)} aria-label="Retirer 15 secondes">
            −15
          </button>
          <button type="button" className="icon-btn num rest-adjust" onClick={() => adjust(15)} aria-label="Ajouter 15 secondes">
            +15
          </button>
        </>
      )}
      {done ? (
        <button type="button" className="icon-btn icon-btn--plain" onClick={stopRestTimer} aria-label="Fermer le minuteur">
          <X size={22} />
        </button>
      ) : (
        <button type="button" className="btn btn-primary btn-compact rest-skip" onClick={stopRestTimer} aria-label="Passer le repos">
          Passer
        </button>
      )}
      <span className="rest-progress" style={{ transform: `scaleX(${progress})` }} />
    </aside>
  );
}
