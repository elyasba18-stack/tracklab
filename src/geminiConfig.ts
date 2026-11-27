import { useSyncExternalStore } from 'react';
import { DEFAULT_GEMINI_MODEL, isGeminiModel, type GeminiModel } from './copilot/gemini-parser';

/**
 * Configuration du copilote IA (V7) : clé API Google AI Studio et modèle.
 * Stockées UNIQUEMENT dans le localStorage de l'appareil : jamais dans IndexedDB,
 * donc jamais dans l'export JSON de sauvegarde, et jamais dans le code source.
 */
const KEY_STORAGE = 'tracklab.gemini.apiKey';
const MODEL_STORAGE = 'tracklab.gemini.model';
const EVENT = 'tracklab:gemini-config';

export interface GeminiConfig {
  apiKey: string | null;
  model: GeminiModel;
}

let cache: GeminiConfig | null = null;

function read(): GeminiConfig {
  if (cache) return cache;
  let apiKey: string | null = null;
  let model: GeminiModel = DEFAULT_GEMINI_MODEL;
  try {
    apiKey = localStorage.getItem(KEY_STORAGE)?.trim() || null;
    const stored = localStorage.getItem(MODEL_STORAGE);
    if (isGeminiModel(stored)) model = stored;
  } catch {
    /* stockage indisponible (navigation privée stricte) : pas de clé */
  }
  cache = { apiKey, model };
  return cache;
}

function notify(): void {
  cache = null;
  window.dispatchEvent(new Event(EVENT));
}

export function getGeminiConfig(): GeminiConfig {
  return read();
}

export function saveGeminiKey(apiKey: string): void {
  const value = apiKey.trim();
  if (value) localStorage.setItem(KEY_STORAGE, value);
  else localStorage.removeItem(KEY_STORAGE);
  notify();
}

export function clearGeminiKey(): void {
  localStorage.removeItem(KEY_STORAGE);
  notify();
}

export function saveGeminiModel(model: GeminiModel): void {
  localStorage.setItem(MODEL_STORAGE, model);
  notify();
}

/** Format attendu d'une clé Google AI Studio (avertissement seulement, jamais bloquant). */
export const looksLikeGeminiKey = (value: string): boolean => /^AIza[0-9A-Za-z_-]{30,}$/.test(value.trim());

export function useGeminiConfig(): GeminiConfig {
  return useSyncExternalStore(
    (listener) => {
      const onStorage = (e: StorageEvent) => {
        if (e.key === KEY_STORAGE || e.key === MODEL_STORAGE) {
          cache = null;
          listener();
        }
      };
      window.addEventListener(EVENT, listener);
      window.addEventListener('storage', onStorage);
      return () => {
        window.removeEventListener(EVENT, listener);
        window.removeEventListener('storage', onStorage);
      };
    },
    read,
  );
}

/** État du réseau, mis à jour en direct (bascule automatique sur l'analyse locale). */
export function useOnline(): boolean {
  return useSyncExternalStore(
    (listener) => {
      window.addEventListener('online', listener);
      window.addEventListener('offline', listener);
      return () => {
        window.removeEventListener('online', listener);
        window.removeEventListener('offline', listener);
      };
    },
    () => navigator.onLine,
  );
}
