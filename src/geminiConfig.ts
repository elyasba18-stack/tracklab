import { useSyncExternalStore } from 'react';
import { fetchGeminiModels, isGeminiModelName, type GeminiModel } from './copilot/gemini-parser';

/**
 * Configuration du copilote IA (V7) : clé API Google AI Studio et modèle.
 * Stockées UNIQUEMENT dans le localStorage de l'appareil : jamais dans IndexedDB,
 * donc jamais dans l'export JSON de sauvegarde, et jamais dans le code source.
 */
const KEY_STORAGE = 'tracklab.gemini.apiKey';
const MODEL_STORAGE = 'tracklab.gemini.model';
const MODELS_CACHE = 'tracklab.gemini.models';
const CONTEXT_STORAGE = 'tracklab.gemini.shareContext';
/** Préférence par défaut (V9.1) : le modèle flash le plus récent, détecté sur l'API. */
export const AUTO_MODEL = 'auto';
/** Durée de validité de la liste des modèles détectés. */
export const MODEL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const EVENT = 'tracklab:gemini-config';

export interface GeminiConfig {
  apiKey: string | null;
  /** `auto` (le plus récent) ou un modèle choisi. */
  model: GeminiModel;
  /**
   * Partager le contexte d'entraînement compact avec Gemini (V10) : fatigue 72 h et
   * dernières charges. Désactivé par défaut ; activé seulement par l'utilisateur.
   */
  shareContext: boolean;
}

let cache: GeminiConfig | null = null;

function read(): GeminiConfig {
  if (cache) return cache;
  let apiKey: string | null = null;
  let model: GeminiModel = AUTO_MODEL;
  let shareContext = false;
  try {
    shareContext = localStorage.getItem(CONTEXT_STORAGE) === '1';
    apiKey = localStorage.getItem(KEY_STORAGE)?.trim() || null;
    const stored = localStorage.getItem(MODEL_STORAGE);
    if (stored && isGeminiModelName(stored)) model = stored;
  } catch {
    /* stockage indisponible (navigation privée stricte) : pas de clé */
  }
  cache = { apiKey, model, shareContext };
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
  if (model === AUTO_MODEL || !isGeminiModelName(model)) localStorage.removeItem(MODEL_STORAGE);
  else localStorage.setItem(MODEL_STORAGE, model);
  notify();
}

export function saveShareContext(enabled: boolean): void {
  if (enabled) localStorage.setItem(CONTEXT_STORAGE, '1');
  else localStorage.removeItem(CONTEXT_STORAGE);
  notify();
}

// ───────────────────────── Modèles détectés (V9.1) ─────────────────────────

export interface ModelCache {
  at: number;
  models: GeminiModel[];
}

let modelsCache: ModelCache | null | undefined;

export function readModelCache(): ModelCache | null {
  if (modelsCache !== undefined) return modelsCache;
  try {
    const raw = JSON.parse(localStorage.getItem(MODELS_CACHE) ?? 'null') as Partial<ModelCache> | null;
    modelsCache =
      raw && typeof raw.at === 'number' && Array.isArray(raw.models) ? { at: raw.at, models: raw.models.filter(isGeminiModelName) } : null;
  } catch {
    modelsCache = null;
  }
  return modelsCache;
}

export function saveModelCache(models: readonly GeminiModel[], at: number = Date.now()): void {
  try {
    localStorage.setItem(MODELS_CACHE, JSON.stringify({ at, models: models.filter(isGeminiModelName) }));
  } catch {
    /* stockage indisponible : détection à chaque usage */
  }
  modelsCache = undefined;
  notify();
}

/** Ordre d'essai : le modèle choisi (s'il y en a un), puis les modèles détectés du plus récent au plus ancien. */
export function orderModels(models: readonly GeminiModel[], preferred: GeminiModel): GeminiModel[] {
  const first = preferred !== AUTO_MODEL && isGeminiModelName(preferred) ? [preferred] : [];
  return [...new Set([...first, ...models])];
}

/** Modèle affiché comme actif dans Réglages et dans le copilote. */
export function activeModel(preferred: GeminiModel, cache: ModelCache | null): GeminiModel | null {
  return orderModels(cache?.models ?? [], preferred)[0] ?? null;
}

/**
 * Modèles à essayer pour une phrase : liste en cache si elle a moins de 24 h, sinon relue
 * sur l'API (clé dans l'en-tête) ; liste périmée en dernier recours.
 */
export async function resolveGeminiModels(options: {
  apiKey: string | null;
  online: boolean;
  preferred: GeminiModel;
  now?: number;
  fetchImpl?: Parameters<typeof fetchGeminiModels>[0]['fetchImpl'];
}): Promise<GeminiModel[]> {
  const now = options.now ?? Date.now();
  const cached = readModelCache();
  if (cached && cached.models.length > 0 && now - cached.at < MODEL_CACHE_TTL_MS) return orderModels(cached.models, options.preferred);
  if (options.online && options.apiKey?.trim()) {
    const result = await fetchGeminiModels({ apiKey: options.apiKey, fetchImpl: options.fetchImpl });
    if (result.ok && result.models.length > 0) {
      saveModelCache(result.models, now);
      return orderModels(result.models, options.preferred);
    }
  }
  return orderModels(cached?.models ?? [], options.preferred);
}

export function useModelCache(): ModelCache | null {
  return useSyncExternalStore((listener) => {
    window.addEventListener(EVENT, listener);
    return () => window.removeEventListener(EVENT, listener);
  }, readModelCache);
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
