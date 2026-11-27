import { describe, expect, it } from 'vitest';
import { AUTO_CHECK_MIN_INTERVAL_MS, checkRegistrationForUpdate, shouldAutoCheck, type RegistrationLike } from '../updateCheck';

/** Fausse inscription de Service Worker : `update()` peut faire apparaître une version en installation. */
function fakeRegistration(opts: { waiting?: boolean; finds?: 'installed' | 'redundant' | 'never' | null; fails?: boolean } = {}) {
  const listeners: Array<() => void> = [];
  const worker = { state: 'installing', addEventListener: (_: 'statechange', l: () => void) => void listeners.push(l) };
  const reg: RegistrationLike & { updates: number } = {
    waiting: opts.waiting ? {} : null,
    installing: null,
    updates: 0,
    async update() {
      reg.updates++;
      if (opts.fails) throw new Error('réseau');
      if (opts.finds) {
        (reg as { installing: typeof worker | null }).installing = worker;
        if (opts.finds !== 'never') {
          setTimeout(() => {
            worker.state = opts.finds!;
            if (opts.finds === 'installed') (reg as { waiting: unknown }).waiting = {};
            listeners.forEach((l) => l());
          }, 10);
        }
      }
    },
  };
  return reg;
}

describe('mise à jour PWA (v8.2)', () => {
  it('trouve une nouvelle version publiée', async () => {
    const reg = fakeRegistration({ finds: 'installed' });
    expect(await checkRegistrationForUpdate(reg)).toBe('found');
    expect(reg.updates).toBe(1);
  });

  it('signale une application déjà à jour', async () => {
    expect(await checkRegistrationForUpdate(fakeRegistration())).toBe('up-to-date');
    expect(await checkRegistrationForUpdate(fakeRegistration({ finds: 'redundant' }))).toBe('up-to-date');
    expect(await checkRegistrationForUpdate(fakeRegistration({ finds: 'never' }), { timeoutMs: 30 })).toBe('up-to-date');
  });

  it('applique tout de suite une version déjà téléchargée, sans réseau', async () => {
    const reg = fakeRegistration({ waiting: true });
    expect(await checkRegistrationForUpdate(reg, { online: false })).toBe('found');
    expect(reg.updates).toBe(0);
  });

  it('gère hors ligne et serveur injoignable sans erreur', async () => {
    const offline = fakeRegistration({ finds: 'installed' });
    expect(await checkRegistrationForUpdate(offline, { online: false })).toBe('offline');
    expect(offline.updates).toBe(0);
    expect(await checkRegistrationForUpdate(fakeRegistration({ fails: true }))).toBe('error');
  });

  it('limite les vérifications automatiques au retour au premier plan', () => {
    expect(shouldAutoCheck(0, AUTO_CHECK_MIN_INTERVAL_MS)).toBe(true);
    expect(shouldAutoCheck(1000, 1000 + AUTO_CHECK_MIN_INTERVAL_MS - 1)).toBe(false);
  });

  it('reste en mode « prompt » : jamais de bascule ni d’effacement sans accord', async () => {
    const config = (await import('../../vite.config.ts?raw')).default as string;
    expect(config).toContain("registerType: 'prompt'");
    expect(config).not.toMatch(/skipWaiting:\s*true|clientsClaim:\s*true/);
    const src = import.meta.glob(['../pwa.ts', '../updateCheck.ts', '../components/UpdatePill.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    for (const [file, code] of Object.entries(src)) {
      expect(code, `${file} : aucune purge des données`).not.toMatch(/indexedDB\.deleteDatabase|\.delete\(\)|localStorage\.clear|caches\.delete/);
    }
    expect(src['../components/UpdatePill.tsx']).toContain('Nouvelle version disponible');
    expect(src['../pwa.ts']).toMatch(/updateSW\(true\)/);
  });
});
