/**
 * Mémoire conversationnelle du copilote (V10) : historique de la discussion en MÉMOIRE
 * VIVE uniquement (jamais IndexedDB, jamais localStorage, jamais dans les sauvegardes).
 * Transmis à Gemini à chaque tour pour affiner une séance ou un bilan ; effacé par
 * « Réinitialiser la discussion », après 30 min d'inactivité ou au rechargement de l'app.
 */
import { useSyncExternalStore } from 'react';
import type { WorkoutRequest } from './actions';

export interface ConversationTurn {
  role: 'user' | 'model';
  text: string;
  at: number;
}

export interface ConversationState {
  turns: readonly ConversationTurn[];
  /** Dernière demande de séance sur mesure, pour l'affiner au tour suivant (même hors ligne). */
  lastRequest: WorkoutRequest | null;
}

/** Messages gardés (6 échanges) et longueur maximale de chacun. */
export const MAX_MESSAGES = 12;
export const MAX_MESSAGE_LENGTH = 1500;
/** Au-delà, la discussion repart de zéro. */
export const CONVERSATION_IDLE_MS = 30 * 60_000;

const EMPTY: ConversationState = Object.freeze({ turns: Object.freeze([]), lastRequest: null });
let state: ConversationState = EMPTY;
const listeners = new Set<() => void>();

function emit(next: ConversationState): void {
  state = next;
  listeners.forEach((l) => l());
}

const clip = (s: string) => (s.length <= MAX_MESSAGE_LENGTH ? s : `${s.slice(0, MAX_MESSAGE_LENGTH - 1)}…`);

/** Historique à jour : vide si la dernière activité date de plus de 30 min. */
export function getConversation(now: number = Date.now()): ConversationState {
  const last = state.turns[state.turns.length - 1];
  if (last && now - last.at > CONVERSATION_IDLE_MS) state = EMPTY;
  return state;
}

/** Ajoute un échange (phrase de l'utilisateur + réponse du copilote) ; garde les 12 derniers messages. */
export function addExchange(userText: string, modelText: string, request: WorkoutRequest | null, now: number = Date.now()): void {
  const current = getConversation(now);
  const turns = [...current.turns, { role: 'user' as const, text: clip(userText.trim()), at: now }, { role: 'model' as const, text: clip(modelText), at: now }];
  emit({ turns: Object.freeze(turns.slice(-MAX_MESSAGES)), lastRequest: request ?? current.lastRequest });
}

export function clearConversation(): void {
  emit(EMPTY);
}

/** Nombre d'échanges (question + réponse) en mémoire. */
export const exchangeCount = (s: ConversationState) => Math.floor(s.turns.length / 2);

export function useConversation(): ConversationState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}
