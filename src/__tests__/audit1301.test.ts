/**
 * Audit V13.0.1 : code mort retiré, aucune couleur en dur hors de la palette, politique de
 * sécurité du contenu limitée aux seuls hôtes externes de l'app.
 */
import { describe, expect, it } from 'vitest';
import { PALETTE, hexToRgb } from '../theme';
import { CONTENT_SECURITY_POLICY } from '../../vite.config';
import { CARTO_TILE_URL, OSM_TILE_URL } from '../mapConfig';
import { GEMINI_HOST } from '../copilot/gemini-parser';
import * as metrics from '../utils/metrics';
import * as fatigue from '../utils/muscleFatigue';
import * as csv from '../utils/csvImport';
import * as bmi from '../utils/bmi';

const css = (import.meta.glob('../index.css', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)['../index.css']!;
const sources = import.meta.glob(['../**/*.{ts,tsx}', '!../__tests__/**', '!../theme.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('palette (audit v13.0.1)', () => {
  it('chaque couleur de la palette est un jeton de index.css', () => {
    const tokens: Record<keyof typeof PALETTE, string> = {
      accent: '--accent',
      black: '--on-accent',
      steel: '--steel',
      green: '--green',
      orange: '--orange',
      red: '--red',
      grey: '--chart-grey',
      neutral: '--fill-neutral',
    };
    for (const [name, token] of Object.entries(tokens)) {
      const m = new RegExp(`${token}:\\s*(#[0-9a-f]{6})`, 'i').exec(css);
      expect(m?.[1]?.toLowerCase(), name).toBe(PALETTE[name as keyof typeof PALETTE]);
    }
    expect(hexToRgb('#8e9bae')).toEqual([0x8e, 0x9b, 0xae]);
  });

  it('aucune couleur hexadécimale en dur dans le code TypeScript hors de la palette', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    const offenders = Object.entries(sources)
      .filter(([, code]) => /['"`]#[0-9a-fA-F]{6}\b/.test(code))
      .map(([f]) => f);
    expect(offenders).toEqual([]);
  });
});

describe('politique de sécurité du contenu (audit v13.0.1)', () => {
  const directive = (name: string) => CONTENT_SECURITY_POLICY.split('; ').find((d) => d.startsWith(`${name} `)) ?? '';

  it('scripts et connexions : seulement l’app et l’API Gemini', () => {
    expect(directive('script-src')).toBe("script-src 'self'");
    expect(directive('connect-src')).toBe(`connect-src 'self' https://${GEMINI_HOST}`);
    expect(directive('object-src')).toBe("object-src 'none'");
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/unsafe-eval|\*\s|https:\s|http:/);
  });

  it('images : tuiles OpenStreetMap et CARTO autorisées', () => {
    for (const url of [OSM_TILE_URL, CARTO_TILE_URL]) expect(directive('img-src')).toContain(new URL(url.replace(/\{[^}]+\}/g, '0')).origin);
  });

  it('ajoutée au build seulement (le serveur de développement a besoin d’un script en ligne)', async () => {
    const config = (await import('../../vite.config?raw')).default as string;
    expect(config).toContain("apply: 'build'");
    expect(config).toContain('http-equiv="Content-Security-Policy"');
  });
});

describe('code mort retiré (audit v13.0.1)', () => {
  it('fonctions jamais appelées par l’app supprimées', () => {
    expect('tonnageByExercise' in metrics).toBe(false);
    expect('exercisesForMuscle' in fatigue).toBe(false);
    expect('exercisesForParent' in fatigue).toBe(false);
    expect('PRIMARY_WEIGHT' in fatigue).toBe(false);
    expect('formatImportSummary' in csv).toBe(false);
    expect('weightForBmi' in bmi).toBe(false);
  });

  it('aucun journal de débogage ni injection HTML', () => {
    const offenders = Object.entries(sources)
      .filter(([, code]) => /console\.(log|debug|info)\(|dangerouslySetInnerHTML|\.innerHTML\s*=|\beval\(|new Function\(/.test(code))
      .map(([f]) => f);
    expect(offenders).toEqual([]);
  });
});
