/**
 * Recherche manuelle de mise à jour (V8.2), indépendante de React et de Workbox pour
 * être testée. Une mise à jour ne remplace QUE les fichiers de l'app (Service Worker et
 * précache) : IndexedDB, le localStorage et les tuiles en cache ne sont jamais touchés.
 */

/** Sous-ensemble de `ServiceWorkerRegistration` utilisé ici. */
export interface RegistrationLike {
  readonly waiting: unknown;
  readonly installing: { readonly state: string; addEventListener(type: 'statechange', listener: () => void): void } | null;
  update(): Promise<unknown>;
}

export type UpdateCheckResult = 'found' | 'up-to-date' | 'offline' | 'error';

/** Attend la fin d'installation d'une nouvelle version (ou renonce après `timeoutMs`). */
function waitForInstalled(registration: RegistrationLike, timeoutMs: number): Promise<boolean> {
  if (registration.waiting) return Promise.resolve(true);
  const worker = registration.installing;
  if (!worker) return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(Boolean(registration.waiting)), timeoutMs);
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' || worker.state === 'activated') finish(true);
      else if (worker.state === 'redundant') finish(false);
    });
  });
}

/**
 * Interroge le serveur (`registration.update()`) : `found` si une nouvelle version est
 * prête à être appliquée, `up-to-date` sinon.
 */
export async function checkRegistrationForUpdate(
  registration: RegistrationLike,
  { online = true, timeoutMs = 10_000 }: { online?: boolean; timeoutMs?: number } = {},
): Promise<UpdateCheckResult> {
  if (registration.waiting) return 'found';
  if (!online) return 'offline';
  try {
    await registration.update();
  } catch {
    return 'error';
  }
  return (await waitForInstalled(registration, timeoutMs)) ? 'found' : 'up-to-date';
}

/** Vérification automatique au retour au premier plan : au plus une fois par intervalle. */
export const AUTO_CHECK_MIN_INTERVAL_MS = 5 * 60_000;
/** Vérification de fond tant que l'app reste ouverte. */
export const AUTO_CHECK_PERIOD_MS = 30 * 60_000;

export function shouldAutoCheck(lastCheckAt: number, now: number): boolean {
  return now - lastCheckAt >= AUTO_CHECK_MIN_INTERVAL_MS;
}
