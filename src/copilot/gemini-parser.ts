/**
 * Copilote IA (V7) — interprétation en langage naturel via l'API REST officielle
 * Google Gemini (Google AI Studio), avec repli automatique sur le parseur local.
 *
 * Garde-fous (vérifiés par src/__tests__/workout.test.ts) :
 *  - SEUL fichier de l'app autorisé à appeler le réseau, et uniquement
 *    https://generativelanguage.googleapis.com ;
 *  - n'envoie que la phrase saisie et la liste des exercices (nom, identifiant,
 *    modalité, synonymes) : ni historique, ni poids de corps, ni autre donnée ;
 *  - la clé API (fournie par l'appelant, stockée sur l'appareil) part dans l'en-tête
 *    `x-goog-api-key`, jamais dans l'URL ;
 *  - aucune lecture ni écriture de la base : ne renvoie que des propositions
 *    (`ParsedWorkoutAction[]`), enregistrées seulement après « Valider et enregistrer ».
 */
import type { Exercise } from '../types/workout';
import { synonymsOf } from './synonyms';
import { interpretLocally } from './nlParser';
import { MAX_SETS_PER_ACTION, sanitizeDraft, type InterpretResult, type ParsedWorkoutAction } from './actions';

export const GEMINI_HOST = 'generativelanguage.googleapis.com';
export const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'] as const;
export type GeminiModel = (typeof GEMINI_MODELS)[number];
export const DEFAULT_GEMINI_MODEL: GeminiModel = 'gemini-2.5-flash';
export const GEMINI_MODEL_LABELS: Readonly<Record<GeminiModel, string>> = {
  'gemini-2.5-flash': 'Gemini 2.5 Flash (recommandé)',
  'gemini-2.5-flash-lite': 'Gemini 2.5 Flash-Lite (rapide, économe en quota)',
};
const REQUEST_TIMEOUT_MS = 15_000;

type ExerciseInfo = Pick<Exercise, 'id' | 'name' | 'trackingMode' | 'tracksDistance'>;
type FetchLike = (input: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

export const isGeminiModel = (v: unknown): v is GeminiModel => typeof v === 'string' && (GEMINI_MODELS as readonly string[]).includes(v);

const endpoint = (model: GeminiModel, method: string) => `https://${GEMINI_HOST}/v1beta/models/${model}${method}`;

// ───────────────────────────── Requête ─────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

/** Schéma de réponse imposé à Gemini (sous-ensemble OpenAPI accepté par l'API). */
const SET_SCHEMA = {
  type: 'OBJECT',
  properties: {
    weightKg: { type: 'NUMBER' },
    addedWeightKg: { type: 'NUMBER' },
    reps: { type: 'INTEGER' },
    durationSec: { type: 'NUMBER' },
    distanceMeters: { type: 'NUMBER', nullable: true },
    rpe: { type: 'NUMBER', nullable: true },
  },
  required: ['weightKg', 'addedWeightKg', 'reps', 'durationSec'],
} as const;

export const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    actions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          kind: { type: 'STRING', enum: ['add-sets', 'log-past-session', 'adjust-load'] },
          exerciseId: { type: 'STRING', nullable: true },
          sets: { type: 'ARRAY', items: SET_SCHEMA },
          date: { type: 'STRING', nullable: true, description: 'YYYY-MM-DDTHH:mm, heure locale' },
          title: { type: 'STRING', nullable: true },
          entries: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: { exerciseId: { type: 'STRING' }, sets: { type: 'ARRAY', items: SET_SCHEMA } },
              required: ['exerciseId', 'sets'],
            },
          },
          weightKg: { type: 'NUMBER', nullable: true },
          addedWeightKg: { type: 'NUMBER', nullable: true },
          reps: { type: 'INTEGER', nullable: true },
        },
        required: ['kind'],
      },
    },
    error: { type: 'STRING', nullable: true },
  },
  required: ['actions'],
} as const;

/** Consignes système : règles + liste des exercices autorisés (identifiants exacts). */
export function buildSystemInstruction(exercises: readonly ExerciseInfo[], now: number): string {
  const catalog = exercises
    .map((e) => {
      const synonyms = synonymsOf(e.id);
      return `${e.id} | ${e.name} | ${e.trackingMode}${e.tracksDistance ? ' (distance)' : ''}${synonyms.length ? ` | ${synonyms.join(', ')}` : ''}`;
    })
    .join('\n');
  return [
    'Tu convertis une phrase en français décrivant un entraînement en actions JSON pour l\'app TrackLab.',
    `Aujourd'hui : ${WEEKDAYS[new Date(now).getDay()]} ${localDate(now)}.`,
    'Règles :',
    '- Utilise UNIQUEMENT les identifiants d\'exercices de la liste ci-dessous ; n\'en invente jamais.',
    '- "add-sets" : séries à ajouter à la séance en cours (exerciseId + sets, une entrée par série).',
    '- "log-past-session" : la phrase décrit une séance déjà faite un autre jour (hier, lundi…) : date (YYYY-MM-DDTHH:mm, 18:00 si l\'heure n\'est pas dite), title facultatif, entries.',
    '- "adjust-load" : demande de changer la charge ou les reps des séries restantes (exerciseId + weightKg / addedWeightKg / reps).',
    '- Modalités : weighted = weightKg + reps ; bodyweight = reps + addedWeightKg (lest, 0 si aucun) ; timed = durationSec (secondes) et distanceMeters si une distance est donnée.',
    '- "4x10" ou "4 séries de 10" = 4 entrées identiques dans sets. RPE seulement s\'il est dit.',
    '- Si rien n\'est compréhensible, renvoie actions: [] et error: une courte explication en français.',
    'Exercices (id | nom | modalité | synonymes) :',
    catalog,
  ].join('\n');
}

export interface GeminiRequest {
  url: string;
  init: RequestInit;
}

/** Requête `generateContent` en JSON structuré. La clé n'apparaît que dans l'en-tête. */
export function buildGeminiRequest(
  text: string,
  options: { apiKey: string; model: GeminiModel; exercises: readonly ExerciseInfo[]; now: number },
): GeminiRequest {
  return {
    url: endpoint(options.model, ':generateContent'),
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': options.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: buildSystemInstruction(options.exercises, options.now) }] },
        contents: [{ role: 'user', parts: [{ text: text.slice(0, 500) }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: GEMINI_RESPONSE_SCHEMA,
          temperature: 0,
        },
      }),
    },
  };
}

// ───────────────────────────── Réponse ─────────────────────────────

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Texte JSON renvoyé par le modèle, ou erreur lisible (blocage, réponse vide). */
export function extractGeminiText(response: unknown): { text: string } | { error: string } {
  if (!isRecord(response)) return { error: 'Réponse Gemini illisible.' };
  const feedback = response.promptFeedback;
  if (isRecord(feedback) && typeof feedback.blockReason === 'string') {
    return { error: `Gemini a refusé la demande (${feedback.blockReason}).` };
  }
  const candidate = Array.isArray(response.candidates) ? response.candidates[0] : undefined;
  const parts = isRecord(candidate) && isRecord(candidate.content) && Array.isArray(candidate.content.parts) ? candidate.content.parts : [];
  const text = parts.map((p: unknown) => (isRecord(p) && typeof p.text === 'string' ? p.text : '')).join('');
  return text.trim() ? { text } : { error: 'Réponse Gemini vide.' };
}

/** « 2026-11-26T18:30 » (heure locale) → horodatage ; jour seul → 18 h. */
function parseLocalDateTime(value: unknown, now: number): number | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(value.trim());
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), m[4] ? Number(m[4]) : 18, m[5] ? Number(m[5]) : 0);
  const time = date.getTime();
  if (!Number.isFinite(time)) return null;
  return Math.min(time, now); // jamais dans le futur
}

/**
 * Valide le JSON du modèle : identifiants d'exercices connus, séries cohérentes avec
 * la modalité (bornes de sécurité), au plus 20 séries par action. Ce qui ne passe pas
 * est écarté et signalé, jamais « deviné ».
 */
export function parseGeminiActions(
  json: unknown,
  exercises: readonly ExerciseInfo[],
  now: number,
): { actions: ParsedWorkoutAction[]; warnings: string[]; error: string | null } {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const warnings: string[] = [];
  if (!isRecord(json) || !Array.isArray(json.actions)) return { actions: [], warnings, error: 'Réponse Gemini au mauvais format.' };

  const setsFor = (raw: unknown, exerciseId: unknown): { exerciseId: string; sets: ReturnType<typeof sanitizeDraft>[] } | null => {
    const exercise = typeof exerciseId === 'string' ? byId.get(exerciseId) : undefined;
    if (!exercise) {
      warnings.push(`Exercice inconnu ignoré (${String(exerciseId)}).`);
      return null;
    }
    const list = Array.isArray(raw) ? raw.slice(0, MAX_SETS_PER_ACTION) : [];
    const sets = list.filter(isRecord).map((s) => sanitizeDraft(s, exercise.trackingMode));
    return sets.length > 0 ? { exerciseId: exercise.id, sets } : null;
  };

  const actions: ParsedWorkoutAction[] = [];
  for (const raw of json.actions) {
    if (!isRecord(raw)) continue;
    if (raw.kind === 'add-sets') {
      const entry = setsFor(raw.sets, raw.exerciseId);
      if (entry) actions.push({ kind: 'add-sets', ...entry });
    } else if (raw.kind === 'log-past-session') {
      const startedAt = parseLocalDateTime(raw.date, now);
      const entries = (Array.isArray(raw.entries) ? raw.entries : [])
        .filter(isRecord)
        .map((e) => setsFor(e.sets, e.exerciseId))
        .filter((e): e is NonNullable<typeof e> => e !== null);
      if (startedAt === null) warnings.push('Séance passée sans date valide ignorée.');
      else if (entries.length > 0) {
        actions.push({
          kind: 'log-past-session',
          startedAt,
          title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 80) : null,
          entries,
        });
      }
    } else if (raw.kind === 'adjust-load') {
      const exercise = typeof raw.exerciseId === 'string' ? byId.get(raw.exerciseId) : undefined;
      const value = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, max) : null);
      if (!exercise) warnings.push(`Exercice inconnu ignoré (${String(raw.exerciseId)}).`);
      else {
        const weightKg = exercise.trackingMode === 'weighted' ? value(raw.weightKg, 1000) : null;
        const addedWeightKg = exercise.trackingMode === 'bodyweight' ? value(raw.addedWeightKg, 300) : null;
        const reps = exercise.trackingMode === 'timed' ? null : value(raw.reps, 999);
        if (weightKg !== null || addedWeightKg !== null || reps !== null) {
          actions.push({ kind: 'adjust-load', exerciseId: exercise.id, weightKg, addedWeightKg, reps: reps === null ? null : Math.round(reps) });
        }
      }
    }
  }
  const error = actions.length === 0 ? (typeof json.error === 'string' && json.error.trim() ? json.error.trim() : 'Aucune action reconnue.') : null;
  return { actions, warnings, error };
}

// ───────────────────────────── Appels réseau ─────────────────────────────

function httpError(status: number): string {
  if (status === 400 || status === 401 || status === 403) return 'Clé API refusée par Google (vérifiez-la dans Réglages).';
  if (status === 404) return 'Modèle Gemini indisponible.';
  if (status === 429) return 'Quota Gemini atteint, réessayez plus tard.';
  return `Erreur Gemini (${status}).`;
}

async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

export type ConnectionStatus = 'connected' | 'missing-key' | 'invalid-key' | 'offline' | 'error';

/** « Tester la connexion » : lecture des métadonnées du modèle avec la clé fournie. */
export async function testGeminiConnection(options: {
  apiKey: string;
  model: GeminiModel;
  online?: boolean;
  fetchImpl?: FetchLike;
}): Promise<{ status: ConnectionStatus; message: string }> {
  if (!options.apiKey.trim()) return { status: 'missing-key', message: 'Clé non configurée.' };
  if (options.online === false) return { status: 'offline', message: 'Hors ligne.' };
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as FetchLike);
  try {
    const response = await withTimeout((signal) =>
      fetchImpl(endpoint(options.model, ''), { method: 'GET', headers: { 'x-goog-api-key': options.apiKey.trim() }, signal }),
    );
    if (response.ok) return { status: 'connected', message: 'Connecté.' };
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      return { status: 'invalid-key', message: httpError(response.status) };
    }
    return { status: 'error', message: httpError(response.status) };
  } catch {
    return { status: 'offline', message: 'Erreur réseau ou hors ligne.' };
  }
}

export interface InterpretOptions {
  apiKey: string | null;
  model: GeminiModel;
  online: boolean;
  exercises: readonly ExerciseInfo[];
  now?: number;
  fetchImpl?: FetchLike;
}

/**
 * Interprète une phrase : Gemini si une clé est configurée et le réseau disponible,
 * sinon (ou en cas d'échec) parseur local, sans erreur bloquante.
 */
export async function interpretCommand(text: string, options: InterpretOptions): Promise<InterpretResult> {
  const now = options.now ?? Date.now();
  const local = (notice: string | null): InterpretResult => {
    const result = interpretLocally(text, options.exercises, now);
    return { ...result, notice: [notice, result.notice].filter(Boolean).join(' ') || null };
  };

  if (!options.online) return local('Hors ligne : analyse locale.');
  if (!options.apiKey?.trim()) return local('Clé API non configurée : analyse locale.');

  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as FetchLike);
  try {
    const request = buildGeminiRequest(text, { apiKey: options.apiKey.trim(), model: options.model, exercises: options.exercises, now });
    const response = await withTimeout((signal) => fetchImpl(request.url, { ...request.init, signal }));
    if (!response.ok) return local(`${httpError(response.status)} Analyse locale.`);
    const extracted = extractGeminiText(await response.json());
    if ('error' in extracted) return local(`${extracted.error} Analyse locale.`);
    let json: unknown;
    try {
      json = JSON.parse(extracted.text);
    } catch {
      return local('Réponse Gemini invalide : analyse locale.');
    }
    const parsed = parseGeminiActions(json, options.exercises, now);
    if (parsed.actions.length === 0) {
      // Gemini n'a rien compris : le parseur local tente sa chance avant d'abandonner.
      const fallback = interpretLocally(text, options.exercises, now);
      return fallback.actions.length > 0
        ? { ...fallback, notice: 'Gemini n\'a rien reconnu : analyse locale.' }
        : { source: 'gemini', model: options.model, actions: [], notice: null, error: parsed.error };
    }
    return {
      source: 'gemini',
      model: options.model,
      actions: parsed.actions,
      notice: parsed.warnings.length > 0 ? parsed.warnings.join(' ') : null,
      error: null,
    };
  } catch {
    return local('Gemini injoignable : analyse locale.');
  }
}
