/**
 * Copilote IA (V7) — interprétation en langage naturel via l'API REST officielle
 * Google Gemini (Google AI Studio), avec repli automatique sur le parseur local.
 *
 * Garde-fous (vérifiés par src/__tests__/workout.test.ts) :
 *  - SEUL fichier de l'app autorisé à appeler le réseau, et uniquement
 *    https://generativelanguage.googleapis.com ;
 *  - n'envoie que la phrase saisie et la liste des exercices (nom, identifiant,
 *    modalité, synonymes) : ni historique, ni poids de corps, ni autre donnée.
 *    En mode Question (V9), Gemini ne fait que COMPRENDRE la question ; la réponse est
 *    calculée sur l'appareil (copilot/answers.ts), à partir des données locales ;
 *  - la clé API (fournie par l'appelant, stockée sur l'appareil) part dans l'en-tête
 *    `x-goog-api-key`, jamais dans l'URL ;
 *  - aucune lecture ni écriture de la base : ne renvoie que des propositions
 *    (`ParsedWorkoutAction[]`), enregistrées seulement après « Valider et enregistrer ».
 */
import { MUSCLE_GROUPS, MUSCLE_LABELS, TEMPLATE_ENVIRONMENTS, type Exercise, type MuscleGroup } from '../types/workout';
import { synonymsOf } from './synonyms';
import { interpretLocalFull } from './understand';
import type { ConversationTurn } from './conversation';
import { MAX_EXERCISE_NOTE_LENGTH, MAX_NOTE_LENGTH } from './sensations';
import {
  hasReview,
  MAX_SETS_PER_ACTION,
  QUESTION_INTENTS,
  sanitizeDraft,
  type CopilotQuestion,
  type InterpretResult,
  type ParsedWorkoutAction,
  type SessionReview,
  type WorkoutRequest,
} from './actions';

export const GEMINI_HOST = 'generativelanguage.googleapis.com';
/**
 * Nom de modèle Gemini (V9.1) : aucun nom figé dans le code. La liste des modèles « flash »
 * compatibles `generateContent` est lue sur l'API (`fetchGeminiModels`), du plus récent au
 * plus ancien, avec repli sur le suivant en cas d'indisponibilité ou de quota.
 */
export type GeminiModel = string;
const REQUEST_TIMEOUT_MS = 15_000;
/** Nombre de modèles essayés au plus pour une même phrase. */
export const MAX_MODEL_ATTEMPTS = 3;

type ExerciseInfo = Pick<Exercise, 'id' | 'name' | 'trackingMode' | 'tracksDistance'>;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
type FetchLike = (input: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

export const isGeminiModelName = (v: unknown): v is GeminiModel => typeof v === 'string' && /^gemini-[a-z0-9][a-z0-9.-]*$/i.test(v);

/** Variantes spécialisées écartées (image, voix, temps réel, embeddings…). */
const SPECIALIZED = /(image|tts|audio|live|embedding|vision|native|thinking|computer|robotics|-8b)/i;
const versionOf = (name: string) => {
  const m = /^gemini-(\d+(?:\.\d+)?)/i.exec(name);
  return m ? Number.parseFloat(m[1]!) : 0;
};

/**
 * Modèles « flash » compatibles `generateContent`, du plus récent au plus ancien : version
 * la plus haute d'abord, puis stable avant préversion, puis flash avant flash-lite.
 */
export function pickFlashModels(response: unknown): GeminiModel[] {
  const list = isRecord(response) && Array.isArray(response.models) ? response.models : [];
  const names = list
    .filter(isRecord)
    .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
    .map((m) => (typeof m.name === 'string' ? m.name.replace(/^models\//, '') : ''))
    .filter((n) => isGeminiModelName(n) && /flash/i.test(n) && !SPECIALIZED.test(n));
  const key = (n: string) => [versionOf(n), /preview|exp/i.test(n) ? 0 : 1, /lite/i.test(n) ? 0 : 1, /latest/i.test(n) ? 0 : 1];
  return [...new Set(names)].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i]! - ka[i]!;
    return a.length - b.length || a.localeCompare(b);
  });
}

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
    mode: { type: 'STRING', enum: ['log', 'question', 'create_workout'] },
    workoutRequest: {
      type: 'OBJECT',
      nullable: true,
      properties: {
        targetMuscles: { type: 'ARRAY', items: { type: 'STRING', enum: [...MUSCLE_GROUPS] } },
        avoidMuscles: { type: 'ARRAY', items: { type: 'STRING', enum: [...MUSCLE_GROUPS] } },
        exerciseIds: { type: 'ARRAY', items: { type: 'STRING' } },
        environment: { type: 'STRING', nullable: true, enum: [...TEMPLATE_ENVIRONMENTS] },
        exerciseCount: { type: 'INTEGER', nullable: true },
      },
    },
    review: {
      type: 'OBJECT',
      nullable: true,
      properties: {
        sessionNote: { type: 'STRING', nullable: true },
        suggestedRpe: { type: 'INTEGER', nullable: true },
        extraFatiguedMuscles: { type: 'ARRAY', items: { type: 'STRING', enum: [...MUSCLE_GROUPS] } },
        exerciseNotes: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: { exerciseId: { type: 'STRING' }, note: { type: 'STRING' } },
            required: ['exerciseId', 'note'],
          },
        },
      },
    },
    question: {
      type: 'OBJECT',
      nullable: true,
      properties: {
        intent: { type: 'STRING', enum: [...QUESTION_INTENTS] },
        exerciseId: { type: 'STRING', nullable: true },
        muscle: { type: 'STRING', nullable: true, enum: [...MUSCLE_GROUPS] },
      },
      required: ['intent'],
    },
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
    '- Sensations (V9) : si la phrase exprime un ressenti (fatigue, cuit, mort, crampe, douleur, poigne, congestion, facile, en forme…), remplis "review" EN PLUS des actions éventuelles :',
    '  · sessionNote : bilan clair et structuré en français (1 à 3 phrases courtes reprenant uniquement ce qui est dit, sans rien inventer) ;',
    '  · suggestedRpe : difficulté globale 1-10 seulement si elle est exprimée (mort / impossible de tenir → 9, dur → 8, fatigué → 7, correct → 6, facile / bonne énergie → 5) ;',
    '  · extraFatiguedMuscles : muscles cités avec une douleur, une brûlure ou une crampe (identifiants ci-dessous) ;',
    '  · exerciseNotes : sensation liée à un exercice précis (exerciseId de la liste + note de 80 caractères au plus).',
    '- Question (V9) : si la phrase est une question sur les données de l\'utilisateur, mode "question", actions: [], question: { intent, exerciseId, muscle }. Intentions : fatigue (muscles encore fatigués, muscle facultatif), sessions-week (nombre de séances cette semaine), last-performance (dernière charge ou dernières séries sur un exercice), personal-record (records d\'un exercice), last-session (dernière séance), weekly-summary (séries, progression, muscle à travailler), bodyweight (poids de corps), unknown. Ne réponds JAMAIS toi-même : l\'app calcule la réponse sur l\'appareil.',
    '- Une phrase qui commence par « ressenti », « ressentis », « bilan », « sensations », « je me suis senti » ou « je me sens » est TOUJOURS un bilan : remplis review.sessionNote (et le reste si possible), même sans exercice ni chiffre.',
    '- Séance sur mesure : si l\'utilisateur demande de créer, proposer ou préparer une séance, mode "create_workout", actions: [], workoutRequest : targetMuscles (faisceaux à travailler ; « dos » = lats et traps_mid_rhomboids ; « pecs » = chest_upper, chest_mid et chest_lower ; « épaules » = deltoid_anterior, deltoid_lateral et deltoid_posterior ; « arrière d\'épaule » = deltoid_posterior ; « haut des pecs » = chest_upper), avoidMuscles (muscles à ménager ou à épargner), exerciseIds : 4 à 6 exercices de la liste, des polyarticulaires vers l\'isolation, qui sollicitent les muscles visés sans charger les muscles à ménager, environment (gym, home ou outdoor s\'il est précisé), exerciseCount s\'il est précisé. N\'invente ni charge ni historique : l\'app ajuste la séance sur l\'appareil avec la fatigue et les charges enregistrées.',
    '- Conversation : les messages précédents (user / model) sont le contexte de la discussion. Une nouvelle phrase peut affiner la proposition précédente (séance sur mesure : renvoie la demande complète mise à jour en tenant compte des nouvelles contraintes ; bilan : complète-le).',
    '- Sinon mode "log".',
    '- Si rien n\'est compréhensible, renvoie actions: [] et error: une courte explication en français.',
    `Muscles (id | nom) : ${MUSCLE_GROUPS.map((m) => `${m} | ${MUSCLE_LABELS[m]}`).join(' ; ')}`,
    'Exercices (id | nom | modalité | synonymes) :',
    catalog,
  ].join('\n');
}

export interface GeminiRequest {
  url: string;
  init: RequestInit;
}

/** Réflexion minimale (V10) : réponse rapide, sans phase de « réflexion ». */
export const FAST_THINKING = Object.freeze({ thinkingBudget: 0 });
export const GEMINI_TEMPERATURE = 0.2;

export interface GeminiRequestOptions {
  apiKey: string;
  model: GeminiModel;
  exercises: readonly ExerciseInfo[];
  now: number;
  /** Discussion en cours (V10), du plus ancien au plus récent. */
  history?: readonly ConversationTurn[];
  /** Contexte d'entraînement compact, seulement si l'utilisateur l'a activé (V10). */
  context?: string | null;
  /** `false` pour un modèle qui refuse `thinkingConfig`. */
  thinking?: boolean;
}

/** Requête `generateContent` en JSON structuré. La clé n'apparaît que dans l'en-tête. */
export function buildGeminiRequest(text: string, options: GeminiRequestOptions): GeminiRequest {
  const system = buildSystemInstruction(options.exercises, options.now);
  const history = (options.history ?? []).map((turn) => ({ role: turn.role, parts: [{ text: turn.text }] }));
  return {
    url: endpoint(options.model, ':generateContent'),
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': options.apiKey },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: options.context ? `${system}\nContexte d'entraînement partagé par l'utilisateur :\n${options.context}` : system }],
        },
        contents: [...history, { role: 'user', parts: [{ text: text.slice(0, 500) }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: GEMINI_RESPONSE_SCHEMA,
          temperature: GEMINI_TEMPERATURE,
          ...(options.thinking === false ? {} : { thinkingConfig: FAST_THINKING }),
        },
      }),
    },
  };
}

/** Modèles qui ont refusé `thinkingConfig` pendant cette session : requête sans. */
const noThinking = new Set<GeminiModel>();

/** Une erreur 400 qui porte sur la réflexion (modèle sans `thinkingConfig`) ? */
async function isThinkingRejection(response: { json: () => Promise<unknown> }): Promise<boolean> {
  try {
    const body = await response.json();
    const message = isRecord(body) && isRecord(body.error) && typeof body.error.message === 'string' ? body.error.message : '';
    return /thinking/i.test(message);
  } catch {
    return false;
  }
}

// ───────────────────────────── Réponse ─────────────────────────────

/**
 * JSON d'une réponse de modèle, tolérant aux blocs Markdown (```json … ```) et au texte
 * autour : on garde le premier objet `{ … }` complet. `null` si rien d'exploitable.
 */
export function extractJson(text: string): unknown {
  const unfenced = text.replace(/```(?:json)?/gi, '').trim();
  try {
    return JSON.parse(unfenced);
  } catch {
    const start = unfenced.indexOf('{');
    const end = unfenced.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(unfenced.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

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
): {
  actions: ParsedWorkoutAction[];
  warnings: string[];
  error: string | null;
  review: SessionReview | null;
  question: CopilotQuestion | null;
  workoutRequest: WorkoutRequest | null;
} {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const warnings: string[] = [];
  if (!isRecord(json) || !Array.isArray(json.actions)) {
    return { actions: [], warnings, error: 'Réponse Gemini au mauvais format.', review: null, question: null, workoutRequest: null };
  }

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
  const review = parseGeminiReview(json.review, byId, warnings);
  const question = parseGeminiQuestion(json.mode, json.question, byId);
  const workoutRequest = question ? null : parseGeminiWorkoutRequest(json.mode, json.workoutRequest, byId);
  const understood = actions.length > 0 || hasReview(review) || question !== null || workoutRequest !== null;
  const error = understood ? null : typeof json.error === 'string' && json.error.trim() ? json.error.trim() : 'Aucune action reconnue.';
  const special = question !== null || workoutRequest !== null;
  return { actions: special ? [] : actions, warnings, error, review: special ? null : review, question, workoutRequest };
}

/** Demande de séance validée (V9.1) : muscles de la liste fermée, exercices connus, 2 à 8 exercices. */
function parseGeminiWorkoutRequest(mode: unknown, raw: unknown, byId: ReadonlyMap<string, ExerciseInfo>): WorkoutRequest | null {
  if (mode !== 'create_workout' || !isRecord(raw)) return null;
  const muscles = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).filter(isMuscle))];
  const avoidMuscles = muscles(raw.avoidMuscles);
  const targetMuscles = muscles(raw.targetMuscles).filter((m) => !avoidMuscles.includes(m));
  const exerciseIds = [...new Set((Array.isArray(raw.exerciseIds) ? raw.exerciseIds : []).filter((id): id is string => typeof id === 'string' && byId.has(id)))];
  const count = typeof raw.exerciseCount === 'number' && Number.isFinite(raw.exerciseCount) ? Math.min(8, Math.max(2, Math.round(raw.exerciseCount))) : null;
  const environment = (TEMPLATE_ENVIRONMENTS as readonly string[]).includes(String(raw.environment)) ? (raw.environment as WorkoutRequest['environment']) : null;
  return { targetMuscles, avoidMuscles, exerciseIds: exerciseIds.slice(0, 8), environment, exerciseCount: count };
}

const isMuscle = (v: unknown): v is MuscleGroup => typeof v === 'string' && (MUSCLE_GROUPS as readonly string[]).includes(v);
const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/** Bilan de sensations validé (V9) : texte borné, RPE entier 1-10, muscles et exercices connus. */
function parseGeminiReview(raw: unknown, byId: ReadonlyMap<string, ExerciseInfo>, warnings: string[]): SessionReview | null {
  if (!isRecord(raw)) return null;
  const note = typeof raw.sessionNote === 'string' && raw.sessionNote.trim() ? clip(raw.sessionNote.trim(), MAX_NOTE_LENGTH) : null;
  const rpe = typeof raw.suggestedRpe === 'number' && Number.isFinite(raw.suggestedRpe) ? Math.min(10, Math.max(1, Math.round(raw.suggestedRpe))) : null;
  const extraMuscles = [...new Set((Array.isArray(raw.extraFatiguedMuscles) ? raw.extraFatiguedMuscles : []).filter(isMuscle))];
  const exerciseNotes: SessionReview['exerciseNotes'] = [];
  for (const item of Array.isArray(raw.exerciseNotes) ? raw.exerciseNotes : []) {
    if (!isRecord(item) || typeof item.note !== 'string' || !item.note.trim()) continue;
    const exercise = typeof item.exerciseId === 'string' ? byId.get(item.exerciseId) : undefined;
    if (!exercise) {
      warnings.push(`Note d'exercice ignorée (${String(item.exerciseId)}).`);
      continue;
    }
    if (!exerciseNotes.some((e) => e.exerciseId === exercise.id)) exerciseNotes.push({ exerciseId: exercise.id, note: clip(item.note.trim(), MAX_EXERCISE_NOTE_LENGTH) });
  }
  const review: SessionReview = { note, suggestedRpe: rpe, extraMuscles, exerciseNotes };
  return hasReview(review) ? review : null;
}

/** Question validée (V9) : intention connue, exercice connu, muscle valide. */
function parseGeminiQuestion(mode: unknown, raw: unknown, byId: ReadonlyMap<string, ExerciseInfo>): CopilotQuestion | null {
  if (mode !== 'question' || !isRecord(raw)) return null;
  const intent = (QUESTION_INTENTS as readonly string[]).includes(String(raw.intent)) ? (raw.intent as CopilotQuestion['intent']) : 'unknown';
  return {
    intent,
    exerciseId: typeof raw.exerciseId === 'string' && byId.has(raw.exerciseId) ? raw.exerciseId : null,
    muscle: isMuscle(raw.muscle) ? raw.muscle : null,
  };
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

/**
 * Liste des modèles (V9.1) : `GET /v1beta/models`, la clé dans l'en-tête (jamais dans
 * l'URL). Renvoie les modèles « flash » utilisables, du plus récent au plus ancien.
 */
export async function fetchGeminiModels(options: {
  apiKey: string;
  fetchImpl?: FetchLike;
}): Promise<{ ok: true; models: GeminiModel[] } | { ok: false; status: number | null; message: string }> {
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as FetchLike);
  try {
    const response = await withTimeout((signal) =>
      fetchImpl(`https://${GEMINI_HOST}/v1beta/models?pageSize=1000`, { method: 'GET', headers: { 'x-goog-api-key': options.apiKey.trim() }, signal }),
    );
    if (!response.ok) return { ok: false, status: response.status, message: httpError(response.status) };
    return { ok: true, models: pickFlashModels(await response.json()) };
  } catch {
    return { ok: false, status: null, message: 'Erreur réseau ou hors ligne.' };
  }
}

/** « Tester la connexion » : liste des modèles avec la clé fournie ; renvoie les modèles flash trouvés. */
export async function testGeminiConnection(options: {
  apiKey: string;
  online?: boolean;
  fetchImpl?: FetchLike;
}): Promise<{ status: ConnectionStatus; message: string; models: GeminiModel[] }> {
  if (!options.apiKey.trim()) return { status: 'missing-key', message: 'Clé non configurée.', models: [] };
  if (options.online === false) return { status: 'offline', message: 'Hors ligne.', models: [] };
  const result = await fetchGeminiModels(options);
  if (result.ok) {
    return result.models.length > 0
      ? { status: 'connected', message: `Connecté · ${result.models[0]}`, models: result.models }
      : { status: 'error', message: 'Aucun modèle flash disponible pour cette clé.', models: [] };
  }
  if (result.status === 400 || result.status === 401 || result.status === 403) return { status: 'invalid-key', message: result.message, models: [] };
  return { status: result.status === null ? 'offline' : 'error', message: result.message, models: [] };
}

export interface InterpretOptions {
  apiKey: string | null;
  /** Modèles à essayer dans l'ordre (le plus récent d'abord, cf. `fetchGeminiModels`). */
  models: readonly GeminiModel[];
  online: boolean;
  exercises: readonly ExerciseInfo[];
  now?: number;
  fetchImpl?: FetchLike;
  /** Mémoire de discussion (V10) : tours précédents et dernière demande de séance. */
  history?: readonly ConversationTurn[];
  previousRequest?: WorkoutRequest | null;
  /** Contexte compact, seulement si l'utilisateur l'a activé. */
  context?: string | null;
}

/**
 * Interprète une phrase : Gemini si une clé est configurée et le réseau disponible,
 * sinon (ou en cas d'échec) parseur local, sans erreur bloquante.
 */
export async function interpretCommand(text: string, options: InterpretOptions): Promise<InterpretResult> {
  const now = options.now ?? Date.now();
  const local = (notice: string | null): InterpretResult => {
    const result = interpretLocalFull(text, options.exercises, now, { previousRequest: options.previousRequest });
    return { ...result, notice: [notice, result.notice].filter(Boolean).join(' ') || null };
  };

  if (!options.online) return local('Hors ligne : analyse locale.');
  if (!options.apiKey?.trim()) return local('Clé API non configurée : analyse locale.');

  if (options.models.length === 0) return local('Aucun modèle Gemini disponible : analyse locale.');

  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as FetchLike);
  let lastProblem = 'Gemini injoignable.';
  for (const model of options.models.slice(0, MAX_MODEL_ATTEMPTS)) {
    let response: Awaited<ReturnType<FetchLike>>;
    const send = (thinking: boolean) => {
      const request = buildGeminiRequest(text, {
        apiKey: options.apiKey!.trim(),
        model,
        exercises: options.exercises,
        now,
        history: options.history,
        context: options.context,
        thinking,
      });
      return withTimeout((signal) => fetchImpl(request.url, { ...request.init, signal }));
    };
    try {
      response = await send(!noThinking.has(model));
      // Modèle qui ne gère pas `thinkingConfig` : on renvoie la même requête sans, une fois.
      if (response.status === 400 && !noThinking.has(model) && (await isThinkingRejection(response))) {
        noThinking.add(model);
        response = await send(false);
      }
    } catch {
      return local('Gemini injoignable : analyse locale.');
    }
    if (!response.ok) {
      // Clé refusée : inutile d'essayer un autre modèle. Indisponible / quota : modèle suivant.
      if (response.status === 400 || response.status === 401 || response.status === 403) return local(`${httpError(response.status)} Analyse locale.`);
      lastProblem = httpError(response.status);
      continue;
    }
    let extracted: { text: string } | { error: string };
    try {
      extracted = extractGeminiText(await response.json());
    } catch {
      return local('Réponse Gemini illisible : analyse locale.');
    }
    if ('error' in extracted) return local(`${extracted.error} Analyse locale.`);
    const json = extractJson(extracted.text);
    if (json === null) return local('Réponse Gemini invalide : analyse locale.');
    const parsed = parseGeminiActions(json, options.exercises, now);
    if (parsed.error) {
      // Gemini n'a rien compris : l'analyse locale tente sa chance avant d'abandonner.
      const fallback = interpretLocalFull(text, options.exercises, now, { previousRequest: options.previousRequest });
      const understood = fallback.actions.length > 0 || hasReview(fallback.review) || Boolean(fallback.question) || Boolean(fallback.workoutRequest);
      return understood
        ? { ...fallback, notice: 'Gemini n\'a rien reconnu : analyse locale.' }
        : { source: 'gemini', model, actions: [], notice: null, error: parsed.error, review: null, question: null, workoutRequest: null };
    }
    return {
      source: 'gemini',
      model,
      actions: parsed.actions,
      notice: parsed.warnings.length > 0 ? parsed.warnings.join(' ') : null,
      error: null,
      review: parsed.review,
      question: parsed.question,
      workoutRequest: parsed.workoutRequest,
    };
  }
  return local(`${lastProblem} Analyse locale.`);
}
