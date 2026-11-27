/**
 * Dictée vocale (Web Speech API) du copilote (V8.1.1). Hors de `src/copilot/` : c'est
 * de l'interface, sans accès aux données. La reconnaissance doit être lancée dans le
 * gestionnaire du geste utilisateur (politique d'activation des navigateurs mobiles).
 */

export interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}
export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export function getSpeechRecognition(): SpeechRecognitionCtor | undefined {
  if (typeof window === 'undefined') return undefined;
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

/**
 * Nature d'une erreur de reconnaissance :
 * - `denied` : micro refusé ou service bloqué (on ne relance plus l'écoute automatique) ;
 * - `unavailable` : pas de micro ou pas de réseau pour la reconnaissance ;
 * - `silent` : rien entendu, ou arrêt volontaire.
 */
export type SpeechErrorKind = 'denied' | 'unavailable' | 'silent';

export function classifySpeechError(code: string | undefined): SpeechErrorKind {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'denied';
    case 'audio-capture':
    case 'network':
    case 'language-not-supported':
    case 'bad-grammar':
      return 'unavailable';
    default:
      return 'silent'; // no-speech, aborted, inconnu
  }
}

/** Assemble les résultats (provisoires compris) en une phrase. */
export function joinTranscript(results: ArrayLike<ArrayLike<{ transcript: string }>>): string {
  return Array.from(results, (result) => result[0]?.transcript ?? '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}
