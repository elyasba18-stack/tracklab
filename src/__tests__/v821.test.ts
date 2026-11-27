import { afterEach, describe, expect, it } from 'vitest';
import { GPS_LOCK_ACCURACY_M, gpsStatus, shouldAcceptFix } from '../utils/geo';
import { readLastPosition, rememberPosition } from '../lastPosition';

const store = new Map<string, string>();
const fakeStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

afterEach(() => {
  store.clear();
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('précision GPS (v8.2.1)', () => {
  it('n’écrase la position que si le fix est verrouillé ou plus précis', () => {
    expect(GPS_LOCK_ACCURACY_M).toBe(50);
    expect(shouldAcceptFix(null, 1200)).toBe(true); // premier fix, même approximatif
    expect(shouldAcceptFix(1200, 800)).toBe(true); // amélioration
    expect(shouldAcceptFix(800, 1500)).toBe(false); // fix antenne moins bon : ignoré
    expect(shouldAcceptFix(8, 30)).toBe(true); // verrouillé : suit le déplacement
    expect(shouldAcceptFix(8, 60)).toBe(false);
    expect(shouldAcceptFix(null, Number.NaN)).toBe(false);
  });

  it('affiche « GPS ±8 m » une fois verrouillé, « Calibrage » sinon', () => {
    expect(gpsStatus(7.6)).toEqual({ locked: true, text: 'GPS ±8 m' });
    expect(gpsStatus(50)).toEqual({ locked: true, text: 'GPS ±50 m' });
    expect(gpsStatus(1200)).toEqual({ locked: false, text: 'Calibrage GPS (±1200 m)…' });
    expect(gpsStatus(null)).toEqual({ locked: false, text: 'Recherche GPS…' });
  });

  it('ne garde comme position par défaut qu’un fix ≤ 50 m', () => {
    (globalThis as { localStorage?: unknown }).localStorage = fakeStorage;
    expect(rememberPosition(45.76, 4.83, 1200, true)).toBe(false);
    expect(readLastPosition()).toBeNull();
    expect(rememberPosition(45.7612345, 4.8312345, 12, true)).toBe(true);
    expect(readLastPosition()).toMatchObject({ lat: 45.76123, lng: 4.83123 });
    expect(rememberPosition(48.85, 2.35, 51, true)).toBe(false);
    expect(readLastPosition()).toMatchObject({ lat: 45.76123 });
  });

  it('Parcours suit un flux GPS haute précision, nettoyé au démontage', async () => {
    const view = (await import('../views/RouteView.tsx?raw')).default as string;
    expect(view).toMatch(/watchPosition\([\s\S]*enableHighAccuracy: true, maximumAge: 0, timeout: 15_000/);
    expect(view).toContain('return () => navigator.geolocation.clearWatch(id);');
    expect(view).not.toContain('getCurrentPosition');
    expect(view).toContain('accuracy={mapAccuracy}');
    const map = (await import('../components/DarkMap.tsx?raw')).default as string;
    expect(map).toMatch(/L\.circle\(/);
  });
});

describe('barre du copilote (v8.2.1)', () => {
  it('est montée dans <body> en position fixe, au-dessus de tout', async () => {
    const dock = (await import('../components/CopilotDock.tsx?raw')).default as string;
    expect(dock).toMatch(/createPortal\(\s*<>[\s\S]*className=\{`copilot-top[\s\S]*document\.body/);
    // Lecture directe du fichier : un import `?raw` de CSS est vidé par Vitest.
    const fsModule = 'node:fs';
    const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync: (path: URL, encoding: 'utf8') => string };
    const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');
    const rule = css.slice(css.indexOf('.copilot-top {'), css.indexOf('}', css.indexOf('.copilot-top {')));
    expect(rule).toContain('position: fixed;');
    expect(rule).toContain('top: calc(env(safe-area-inset-top, 0px) + 12px);');
    expect(rule).toContain('left: 50%;');
    expect(rule).toContain('transform: translateX(-50%);');
    expect(rule).toMatch(/z-index: 9999;/);
  });
});
