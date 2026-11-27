import { useSyncExternalStore } from 'react';
import { registerSW } from 'virtual:pwa-register';

/**
 * État du Service Worker (V6), affiché dans Réglages.
 * Mode « prompt » : une nouvelle version est téléchargée en arrière-plan puis
 * appliquée seulement quand l'utilisateur touche « Recharger » (jamais en pleine séance).
 */
export type PwaState =
  | 'unsupported' // navigateur sans Service Worker
  | 'dev' // serveur de développement : Service Worker désactivé
  | 'installing'
  | 'offline-ready' // app shell en cache : fonctionne sans réseau
  | 'update-available'
  | 'error';

let state: PwaState = 'installing';
let updateSW: ((reloadPage?: boolean) => Promise<void>) | null = null;
const listeners = new Set<() => void>();

function setState(next: PwaState): void {
  state = next;
  listeners.forEach((listener) => listener());
}

export function initPwa(): void {
  if (!('serviceWorker' in navigator)) {
    setState('unsupported');
    return;
  }
  if (import.meta.env.DEV) {
    setState('dev');
    return;
  }
  updateSW = registerSW({
    immediate: true,
    onOfflineReady: () => setState('offline-ready'),
    onNeedRefresh: () => setState('update-available'),
    onRegisteredSW: (_url, registration) => {
      // Déjà actif (visite précédente) : prêt hors ligne sans attendre onOfflineReady.
      if (registration?.active && state === 'installing') setState('offline-ready');
    },
    onRegisterError: () => setState('error'),
  });
}

/** Applique la mise à jour en attente et recharge la page. */
export async function applyPwaUpdate(): Promise<void> {
  if (updateSW) await updateSW(true);
  else window.location.reload();
}

export function usePwaState(): PwaState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}
