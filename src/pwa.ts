import { useSyncExternalStore } from 'react';
import { registerSW } from 'virtual:pwa-register';
import { AUTO_CHECK_PERIOD_MS, checkRegistrationForUpdate, shouldAutoCheck, type UpdateCheckResult } from './updateCheck';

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
let registration: ServiceWorkerRegistration | undefined;
let lastCheckAt = 0;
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
    onRegisteredSW: (_url, reg) => {
      registration = reg;
      // Déjà actif (visite précédente) : prêt hors ligne sans attendre onOfflineReady.
      if (reg?.active && state === 'installing') setState('offline-ready');
      if (reg) startAutoCheck(reg);
    },
    onRegisterError: () => setState('error'),
  });
}

/**
 * Détection rapide des nouveaux déploiements (V8.2) : vérification au retour au premier
 * plan (au plus toutes les 5 min) et toutes les 30 min. Rien n'est appliqué sans l'accord
 * de l'utilisateur : la pilule « Nouvelle version disponible » s'affiche (onNeedRefresh).
 */
function startAutoCheck(reg: ServiceWorkerRegistration): void {
  lastCheckAt = Date.now();
  const check = () => {
    if (!navigator.onLine || !shouldAutoCheck(lastCheckAt, Date.now())) return;
    lastCheckAt = Date.now();
    void reg.update().catch(() => undefined);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  window.setInterval(check, AUTO_CHECK_PERIOD_MS);
}

export type ManualCheckResult = UpdateCheckResult | 'unavailable';

/**
 * « Vérifier les mises à jour » (Réglages → À propos) : interroge le serveur et, si une
 * nouvelle version est trouvée, l'applique aussitôt (rechargement). IndexedDB intact.
 */
export async function checkForUpdate(): Promise<ManualCheckResult> {
  if (!registration || state === 'unsupported' || state === 'dev') return 'unavailable';
  lastCheckAt = Date.now();
  const result = state === 'update-available' ? 'found' : await checkRegistrationForUpdate(registration, { online: navigator.onLine });
  if (result === 'found') void applyPwaUpdate();
  return result;
}

/** Applique la mise à jour en attente et recharge la page. */
export async function applyPwaUpdate(): Promise<void> {
  if (!updateSW) {
    window.location.reload();
    return;
  }
  // Rechargement normalement déclenché quand la nouvelle version prend le contrôle ;
  // filet de sécurité si la page n'était pas contrôlée (premier chargement) : on recharge quand même.
  window.setTimeout(() => window.location.reload(), RELOAD_FALLBACK_MS);
  await updateSW(true);
}

const RELOAD_FALLBACK_MS = 4000;

export function usePwaState(): PwaState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}
