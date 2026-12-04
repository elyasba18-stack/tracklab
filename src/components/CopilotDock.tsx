import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { classifySpeechError, getSpeechRecognition, joinTranscript, type SpeechRecognitionLike } from '../dictation';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowUp, Check, Mic, MicOff, Pencil, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  addSet,
  applySessionReview,
  createReviewWorkout,
  getActiveWorkout,
  getFinishedWorkouts,
  getSetsForWorkout,
  logPastWorkout,
  saveTemplate,
  startWorkout,
  toDayKey,
  updateSet,
} from '../db/database';
import { muscleDisplayLabel, type MuscleGroup, type PastWorkoutDraft, type WorkoutSet } from '../types/workout';
import { SetDraftList } from './SetDraftEditor';
import { copilotReadonlyAdapter } from '../copilot/readonly-adapter';
import {
  buildSessionSuggestions,
  buildTemplateWarnings,
  planSuggestion,
  summarizeFatigueWarnings,
  type CopilotSuggestion,
} from '../copilot/analyzer';
import { interpretCommand } from '../copilot/gemini-parser';
import { countSets, hasReview, type InterpretResult, type ParsedWorkoutAction, type SessionReview } from '../copilot/actions';
import { answerQuestion, type CopilotAnswer } from '../copilot/answers';
import { planWorkout, type WorkoutPlan } from '../copilot/planner';
import { addExchange, clearConversation, exchangeCount, getConversation, useConversation } from '../copilot/conversation';
import { buildCompactContext } from '../copilot/context';
import { activeModel, resolveGeminiModels, useGeminiConfig, useModelCache, useOnline } from '../geminiConfig';
import { formatKg } from '../utils/metrics';

/**
 * Copilote (V6.1 → V7) : bouton flottant Liquid Glass + panneau qui s'ouvre vers le haut.
 *
 * Le copilote (src/copilot/) ne fait que LIRE et PROPOSER. Les écritures de ce composant
 * (pré-remplir, ajouter des séries, consigner une séance passée) ne partent que d'un clic
 * explicite sur « Appliquer » ou « Valider et enregistrer ».
 */

/** Réponse du copilote gardée en mémoire de discussion (JSON compact, comme celui de Gemini). */
function summarizeForMemory(result: InterpretResult): string {
  return JSON.stringify({
    mode: result.workoutRequest ? 'create_workout' : result.question ? 'question' : 'log',
    ...(result.actions.length ? { actions: result.actions } : {}),
    ...(result.review ? { review: result.review } : {}),
    ...(result.question ? { question: result.question } : {}),
    ...(result.workoutRequest ? { workoutRequest: result.workoutRequest } : {}),
    ...(result.error ? { error: result.error } : {}),
  });
}

type Decision = 'applied' | 'dismissed';
const timeFmt = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const decisionKey = (scope: string) => `tracklab.copilot.${scope}`;
const EMPTY_SETS: WorkoutSet[] = [];

function readDecisions(scope: string): Record<string, Decision> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(decisionKey(scope)) ?? '{}');
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, Decision>) : {};
  } catch {
    return {};
  }
}

function useDecisions(scope: string) {
  const [decisions, setDecisions] = useState<Record<string, Decision>>(() => readDecisions(scope));
  useEffect(() => setDecisions(readDecisions(scope)), [scope]);
  const decide = (id: string, decision: Decision) => {
    const next = { ...readDecisions(scope), [id]: decision };
    localStorage.setItem(decisionKey(scope), JSON.stringify(next));
    setDecisions(next);
  };
  return { decisions, decide };
}

// ───────────────────────────── Dictée (Web Speech API) ─────────────────────────────

const SpeechRecognitionImpl = getSpeechRecognition();
/** Micro refusé pendant cette session : plus d'écoute automatique (le bouton micro reste). */
let micDenied = false;

/**
 * Dictée en français si le navigateur la propose (sinon : micro du clavier, ex. Gboard).
 * `start()` est synchrone : à appeler directement dans le gestionnaire du toucher.
 * `onFallback` est appelé quand l'écoute échoue ou s'achève sans rien entendre.
 */
function useDictation(onText: (text: string) => void, onFallback: () => void, onFinal: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const callbacks = useRef({ onText, onFallback, onFinal });
  callbacks.current = { onText, onFallback, onFinal };
  /** Saisie manuelle demandée pendant l'écoute : pas d'envoi automatique. */
  const manual = useRef(false);
  useEffect(() => () => recognition.current?.abort?.(), []);

  const stop = () => {
    recognition.current?.stop();
  };

  /** Arrête l'écoute SANS envoyer : l'utilisateur reprend la main au clavier. */
  const cancel = () => {
    manual.current = true;
    recognition.current?.stop();
  };

  /** Lance l'écoute ; renvoie `false` si elle n'a pas pu démarrer. */
  const start = (): boolean => {
    if (!SpeechRecognitionImpl) return false;
    recognition.current?.abort?.();
    manual.current = false;
    let heard = false;
    let transcript = '';
    try {
      const r = new SpeechRecognitionImpl();
      r.lang = 'fr-FR';
      r.interimResults = true;
      r.continuous = false;
      r.onresult = (event) => {
        heard = true;
        transcript = joinTranscript(event.results);
        callbacks.current.onText(transcript);
      };
      r.onerror = (event) => {
        if (classifySpeechError(event.error) === 'denied') micDenied = true;
      };
      r.onend = () => {
        if (recognition.current === r) recognition.current = null;
        setListening(false);
        // Mains libres (V10) : fin de la parole = envoi immédiat, sans clic.
        if (heard && transcript.trim() && !manual.current) callbacks.current.onFinal(transcript);
        else if (!heard) callbacks.current.onFallback();
      };
      recognition.current = r;
      r.start();
      setListening(true);
      return true;
    } catch {
      recognition.current = null;
      setListening(false);
      return false;
    }
  };

  const toggle = () => {
    if (listening) stop();
    else if (!start()) onFallback();
  };

  return { supported: Boolean(SpeechRecognitionImpl), listening, start, stop, cancel, toggle };
}

// ───────────────────────────── Prévisualisation éditable ─────────────────────────────

const toInputDateTime = (t: number) => {
  const d = new Date(t);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

interface CopilotDockProps {
  /** Défilement vers le bas : le bouton se range en languette sur le bord droit. */
  tucked: boolean;
  /** Onglet affiché : le panneau se ferme quand on change d'onglet. */
  tab: string;
  /** Ouvre le formulaire du Carnet pré-rempli avec une séance passée proposée. */
  onEditPastSession: (draft: PastWorkoutDraft) => void;
  /** Affiche l'onglet Séance (séance sur mesure démarrée, V9.1). */
  onOpenWorkout?: () => void;
}

export function CopilotDock({ tucked, tab, onEditPastSession, onOpenWorkout }: CopilotDockProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const fabRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [focusTick, setFocusTick] = useState(0);
  const gemini = useGeminiConfig();
  const online = useOnline();

  const workout = useLiveQuery(async () => (await getActiveWorkout()) ?? null, []);
  const sets = useLiveQuery(async () => (workout ? getSetsForWorkout(workout.id) : EMPTY_SETS), [workout?.id]) ?? EMPTY_SETS;
  const exerciseKey = [...new Set(sets.map((s) => s.exerciseId))].join('|');
  const sessionSuggestions = useLiveQuery(
    async () => (exerciseKey ? buildSessionSuggestions(copilotReadonlyAdapter, exerciseKey.split('|')) : []),
    [exerciseKey],
  );
  const fatigue = useLiveQuery(async () => {
    if (workout) return null;
    const [warnings, templates] = await Promise.all([buildTemplateWarnings(copilotReadonlyAdapter), copilotReadonlyAdapter.listTemplates()]);
    return summarizeFatigueWarnings(warnings, templates);
  }, [workout?.id, workout === null]);
  const exercises = useLiveQuery(() => copilotReadonlyAdapter.listExercises(), []);
  const exerciseById = useMemo(() => new Map((exercises ?? []).map((e) => [e.id, e])), [exercises]);

  const { decisions, decide } = useDecisions(workout?.id ?? 'idle');
  const items = useMemo(
    () => [...(sessionSuggestions ?? []), ...(fatigue ? [fatigue] : [])].filter((s) => decisions[s.id] !== 'dismissed'),
    [sessionSuggestions, fatigue, decisions],
  );
  const pending = items.filter((s) => decisions[s.id] !== 'applied').length;

  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [result, setResult] = useState<InterpretResult | null>(null);
  const [actions, setActions] = useState<ParsedWorkoutAction[]>([]);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  // V9 : bilan de sensations (éditable avant validation) et réponse du mode Question.
  const [review, setReview] = useState<SessionReview | null>(null);
  const [reviewMuscles, setReviewMuscles] = useState<MuscleGroup[]>([]);
  const [noteToggles, setNoteToggles] = useState<Record<string, boolean>>({});
  const [noSessionChoice, setNoSessionChoice] = useState<'latest' | 'new'>('latest');
  const [answer, setAnswer] = useState<CopilotAnswer | null>(null);
  const [plan, setPlan] = useState<WorkoutPlan | null>(null);
  const recent = useLiveQuery(async () => {
    const finished = await getFinishedWorkouts();
    const today = toDayKey(Date.now());
    return { today: finished.find((w) => toDayKey(w.startedAt) === today) ?? null, latest: finished[0] ?? null };
  }, []);
  const dictation = useDictation(
    (heard) => {
      setText(heard);
      reset();
    },
    () => setFocusTick((n) => n + 1), // repli silencieux : saisie au clavier
    (heard) => void runAnalyse(heard), // fin de la parole : envoi automatique
  );
  const conversation = useConversation();
  const usesGemini = Boolean(gemini.apiKey) && online;
  const modelCache = useModelCache();

  useEffect(() => setOpen(false), [tab]);
  // Fermeture : l'écoute s'arrête avec la barre.
  useEffect(() => {
    if (!open) dictation.cancel(); // fermer la barre annule la dictée, sans envoi (V10.1.1)
  }, [open]); // seule la fermeture compte
  useEffect(() => {
    if (open && focusTick > 0) inputRef.current?.focus();
  }, [open, focusTick]);

  /** Bouton d'invocation : ouvre la barre ET lance l'écoute dans le même geste (activation utilisateur). */
  function toggleOpen() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    const listening = !micDenied && dictation.start();
    if (!listening) setFocusTick((n) => n + 1);
  }
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        fabRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  async function apply(item: CopilotSuggestion) {
    const plan = planSuggestion(item, sets);
    if (plan.length > 0) {
      for (const step of plan) await updateSet(step.setId, step.patch);
    } else if (workout && item.exerciseId && item.target) {
      const last = [...sets].reverse().find((s) => s.exerciseId === item.exerciseId);
      await addSet(workout.id, item.exerciseId, { ...(last ?? {}), ...item.target });
    }
    decide(item.id, 'applied');
  }

  async function analyse(e: FormEvent) {
    e.preventDefault();
    await runAnalyse(text);
  }

  /** Envoi d'une phrase (clavier ou fin de dictée) : mémoire de discussion transmise à chaque tour. */
  async function runAnalyse(input: string) {
    if (!input.trim() || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFeedback(null);
    setText(input);
    try {
      const memory = getConversation();
      const models = await resolveGeminiModels({ apiKey: gemini.apiKey, online, preferred: gemini.model });
      const context = gemini.shareContext && gemini.apiKey && online ? await buildCompactContext(copilotReadonlyAdapter) : null;
      const interpreted = await interpretCommand(input, {
        apiKey: gemini.apiKey,
        models,
        online,
        exercises: exercises ?? [],
        history: memory.turns,
        previousRequest: memory.lastRequest,
        context,
      });
      addExchange(input, summarizeForMemory(interpreted), interpreted.workoutRequest ?? null);
      setResult(interpreted);
      setActions(interpreted.actions);
      const nextReview = hasReview(interpreted.review) ? interpreted.review : null;
      setReview(nextReview);
      setReviewMuscles(nextReview?.extraMuscles ?? []);
      setNoteToggles(Object.fromEntries((nextReview?.exerciseNotes ?? []).map((n) => [n.exerciseId, true])));
      setNoSessionChoice('latest');
      // Question : réponse calculée sur l'appareil, en lecture seule (aucun enregistrement).
      setAnswer(interpreted.question ? await answerQuestion(interpreted.question, copilotReadonlyAdapter) : null);
      // Séance sur mesure : préparée sur l'appareil (fatigue 72 h, charges du Carnet), rien n'est écrit.
      const nextPlan = interpreted.workoutRequest ? await planWorkout(interpreted.workoutRequest, copilotReadonlyAdapter) : null;
      setPlan(nextPlan);
      if (interpreted.workoutRequest && !nextPlan) setFeedback({ kind: 'error', text: 'Aucun exercice de la bibliothèque ne correspond à cette demande.' });
      if (interpreted.error) setFeedback({ kind: 'error', text: interpreted.error });
    } catch (err) {
      // Jamais de copilote bloqué : l'erreur est affichée, la barre reste utilisable.
      console.error('[TrackLab] Copilote', err);
      setFeedback({ kind: 'error', text: 'Analyse impossible pour le moment. Réessayez.' });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function reset() {
    setResult(null);
    setActions([]);
    setReview(null);
    setReviewMuscles([]);
    setAnswer(null);
    setPlan(null);
  }

  /** « Démarrer cette séance » : séries pré-remplies dans la séance en cours (ou une nouvelle). */
  async function startPlan(current: WorkoutPlan) {
    const active = await getActiveWorkout();
    const target = active ?? (await startWorkout());
    let count = 0;
    for (const item of current.items) {
      for (let i = 0; i < item.sets; i++) {
        await addSet(target.id, item.exerciseId, { weightKg: item.weightKg ?? 0, addedWeightKg: item.addedWeightKg ?? 0, reps: item.repsMax });
        count++;
      }
    }
    setFeedback({
      kind: 'ok',
      text: `${active ? 'Ajouté à la séance en cours' : 'Séance démarrée'} : ${current.items.length} exercices, ${count} séries à valider.`,
    });
    reset();
    setText('');
    onOpenWorkout?.();
  }

  /** « Enregistrer dans mes modèles » : modèle personnel (Séance › Modèles). */
  async function savePlan(current: WorkoutPlan) {
    try {
      const minutes = current.items.reduce((sum, i) => sum + i.sets * (45 + i.restSec), 0) / 60;
      await saveTemplate({
        name: current.name,
        environment: current.environment,
        estimatedMinutes: Math.max(10, Math.round(minutes / 5) * 5),
        items: current.items.map((i) => ({
          exerciseId: i.exerciseId,
          sets: i.sets,
          repsMin: i.repsMin,
          repsMax: i.repsMax,
          durationSec: null,
          distanceMeters: null,
          restSec: i.restSec,
        })),
      });
      setFeedback({ kind: 'ok', text: `Modèle « ${current.name} » enregistré dans Séance › Modèles.` });
      reset();
      setText('');
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Modèle non enregistré.' });
    }
  }

  /** Séance qui recevra le bilan : la séance du jour, sinon au choix (dernière séance ou nouvelle). */
  const reviewTarget = (() => {
    if (actions.some((a) => a.kind === 'add-sets')) return { kind: 'session' as const, label: 'la séance en cours' };
    if (actions.some((a) => a.kind === 'log-past-session')) return { kind: 'past' as const, label: 'la séance consignée ci-dessus' };
    if (workout) return { kind: 'session' as const, label: 'la séance en cours' };
    if (recent?.today) return { kind: 'existing' as const, id: recent.today.id, label: `la séance d’aujourd’hui (${timeFmt.format(recent.today.startedAt)})` };
    if (recent?.latest && noSessionChoice === 'latest') return { kind: 'existing' as const, id: recent.latest.id, label: `la séance du ${dayFmt.format(recent.latest.startedAt)}` };
    return { kind: 'new' as const, label: 'une nouvelle séance du jour' };
  })();
  const needsSessionChoice = !actions.length && !workout && !recent?.today && Boolean(recent?.latest);

  /** « Valider et enregistrer » : seule écriture de la saisie en langage naturel. */
  async function commit() {
    let added = 0;
    let logged = 0;
    let adjusted = 0;
    let sessionId: string | null = null;
    let pastId: string | null = null;
    const errors: string[] = [];
    for (const action of actions) {
      if (action.kind === 'add-sets' && action.sets.length > 0) {
        const target = (await getActiveWorkout()) ?? (await startWorkout());
        sessionId ??= target.id;
        for (const draft of action.sets) {
          const set = await addSet(target.id, action.exerciseId, draft);
          if (draft.rpe !== null) await updateSet(set.id, { rpe: draft.rpe });
          added++;
        }
      } else if (action.kind === 'log-past-session') {
        try {
          const pastWorkout = await logPastWorkout({ startedAt: action.startedAt, title: action.title, templateId: null, entries: action.entries });
          pastId ??= pastWorkout.id;
          logged++;
        } catch (err) {
          errors.push(err instanceof Error ? err.message : 'Séance passée non enregistrée.');
        }
      } else if (action.kind === 'adjust-load') {
        const active = await getActiveWorkout();
        const targets = active ? (await getSetsForWorkout(active.id)).filter((s) => s.exerciseId === action.exerciseId && !s.completed) : [];
        if (targets.length === 0) errors.push('Aucune série restante à ajuster dans la séance en cours.');
        for (const set of targets) {
          await updateSet(set.id, {
            ...(action.weightKg !== null ? { weightKg: action.weightKg } : {}),
            ...(action.addedWeightKg !== null ? { addedWeightKg: action.addedWeightKg } : {}),
            ...(action.reps !== null ? { reps: action.reps } : {}),
          });
          adjusted++;
        }
      }
    }
    // Bilan de sensations (V9), après les séries pour que les muscles s'appliquent aux exercices ajoutés.
    const reviewParts: string[] = [];
    if (review && hasReview({ ...review, extraMuscles: reviewMuscles })) {
      try {
        let targetId: string | null = null;
        if (reviewTarget.kind === 'session') targetId = sessionId ?? (await getActiveWorkout())?.id ?? null;
        else if (reviewTarget.kind === 'past') targetId = pastId;
        else if (reviewTarget.kind === 'existing') targetId = reviewTarget.id;
        else targetId = (await createReviewWorkout()).id;
        if (!targetId) throw new Error('Aucune séance pour enregistrer le bilan.');
        const exerciseNotes = review.exerciseNotes.filter((n) => noteToggles[n.exerciseId] !== false);
        const { musclesUpdated, musclesTargets } = await applySessionReview(targetId, {
          note: review.note,
          rpe: review.suggestedRpe,
          extraMuscles: reviewMuscles,
          muscleExerciseIds: review.exerciseNotes.map((n) => n.exerciseId),
          exerciseNotes,
        });
        if (review.note) reviewParts.push('bilan enregistré dans le Carnet');
        if (review.suggestedRpe !== null) reviewParts.push(`effort ${review.suggestedRpe}/10`);
        if (reviewMuscles.length > 0) {
          reviewParts.push(
            musclesUpdated > 0
              ? `${reviewMuscles.map((m) => muscleDisplayLabel(m)).join(', ')} ajouté${reviewMuscles.length > 1 ? 's' : ''} à la fatigue 72 h`
              : musclesTargets > 0
                ? `${reviewMuscles.map((m) => muscleDisplayLabel(m)).join(', ')} déjà compté${reviewMuscles.length > 1 ? 's' : ''} dans la fatigue 72 h`
                : 'muscles non ajoutés (aucune série dans cette séance)',
          );
        }
        if (exerciseNotes.length > 0) reviewParts.push(`${exerciseNotes.length} note${exerciseNotes.length > 1 ? 's' : ''} technique${exerciseNotes.length > 1 ? 's' : ''}`);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : 'Bilan non enregistré.');
      }
    }
    const parts = [
      added > 0 ? `${added} série${added > 1 ? 's' : ''} ajoutée${added > 1 ? 's' : ''} à la séance (à valider)` : null,
      logged > 0 ? `${logged} séance${logged > 1 ? 's' : ''} consignée${logged > 1 ? 's' : ''} dans le Carnet` : null,
      adjusted > 0 ? `${adjusted} série${adjusted > 1 ? 's' : ''} ajustée${adjusted > 1 ? 's' : ''}` : null,
      ...reviewParts,
    ].filter(Boolean);
    const summary = parts.join(' · ');
    setFeedback(
      errors.length > 0 && parts.length === 0
        ? { kind: 'error', text: errors.join(' ') }
        : { kind: 'ok', text: `${summary.charAt(0).toLocaleUpperCase('fr-FR')}${summary.slice(1)}.${errors.length ? ` ${errors.join(' ')}` : ''}` },
    );
    reset();
    setText('');
  }

  const updateAction = (index: number, next: ParsedWorkoutAction) => setActions((list) => list.map((a, i) => (i === index ? next : a)));
  const nameOf = (id: string) => exerciseById.get(id)?.name ?? 'Exercice inconnu';

  return (
    <div className="copilot-dock">
      {/* V8.2.1 : barre et fond montés dans <body> (portail), en position fixe par rapport à
          l'écran visible, hors de tout parent à transform / filter / backdrop-filter. */}
      {open &&
        createPortal(
          <>
            <button type="button" className="copilot-backdrop" aria-label="Fermer le copilote" onClick={() => setOpen(false)} />
        <section
          id={panelId}
          className={`copilot-top${dictation.listening ? ' copilot-top--listening' : ''}${busy ? ' copilot-top--busy' : ''}`}
          role="dialog"
          aria-label="Copilote"
        >
            <form className="copilot-island" onSubmit={(e) => void analyse(e)}>
              {dictation.listening ? (
                <button
                  type="button"
                  className="copilot-island-tool"
                  onClick={() => {
                    dictation.cancel();
                    setFocusTick((n) => n + 1);
                  }}
                  aria-label="Modifier le texte au clavier (sans envoi automatique)"
                >
                  <Pencil size={18} />
                </button>
              ) : exchangeCount(conversation) > 0 ? (
                <button
                  type="button"
                  className="copilot-island-tool"
                  onClick={() => {
                    clearConversation();
                    reset();
                    setText('');
                    setFeedback({ kind: 'ok', text: 'Discussion réinitialisée.' });
                  }}
                  aria-label={`Réinitialiser la discussion (${exchangeCount(conversation)} échange${exchangeCount(conversation) > 1 ? 's' : ''} en mémoire)`}
                >
                  <RotateCcw size={18} />
                </button>
              ) : (
                <Sparkles size={18} className="copilot-island-icon" aria-hidden="true" />
              )}
              <input
                ref={inputRef}
                type="text"
                value={text}
                onFocus={() => {
                  if (dictation.listening) dictation.cancel(); // saisie clavier : pas d'envoi automatique
                }}
                onChange={(e) => {
                  setText(e.target.value);
                  reset();
                }}
                placeholder={dictation.listening ? 'Je vous écoute…' : 'Séries, ressenti ou question…'}
                aria-label="Décrire des séries en langage naturel (dictée possible)"
                enterKeyHint="send"
                autoComplete="off"
              />
              {dictation.supported && (
                <button
                  type="button"
                  className={`copilot-mic${dictation.listening ? ' copilot-mic--on' : ''}`}
                  aria-pressed={dictation.listening}
                  aria-label={dictation.listening ? 'Arrêter la dictée' : 'Dicter'}
                  onClick={dictation.toggle}
                >
                  {dictation.listening ? <MicOff size={20} /> : <Mic size={20} />}
                </button>
              )}
              <button type="submit" className="copilot-send" aria-label="Analyser" disabled={text.trim() === '' || busy}>
                <ArrowUp size={20} strokeWidth={2.5} />
              </button>
              <button type="button" className="copilot-close" onClick={() => setOpen(false)} aria-label="Fermer le copilote">
                <X size={20} />
              </button>
            </form>
          <div className="copilot-card-top">
            <p className="copilot-status">
              {usesGemini ? `Gemini · ${activeModel(gemini.model, modelCache) ?? 'détection du modèle'} · validation obligatoire` : online ? 'Analyse locale · clé non configurée' : 'Hors ligne · analyse locale'}
            </p>
            {busy && <p className="copilot-empty">{usesGemini ? 'Gemini analyse la phrase…' : 'Analyse…'}</p>}
            {answer && (
              <div className="copilot-answer" role="status">
                <p className="copilot-answer-title">{answer.title}</p>
                <ul className="copilot-answer-lines">
                  {answer.lines.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
                <p className="copilot-source">Réponse calculée sur l’appareil · lecture seule, rien n’est modifié</p>
              </div>
            )}
            {plan && (
              <div className="copilot-plan">
                <p className="copilot-answer-title">{plan.name}</p>
                <ol className="plan-items">
                  {plan.items.map((item) => (
                    <li key={item.exerciseId}>
                      <span className="plan-item-name">{item.name}</span>
                      <span className="plan-item-detail num">
                        {item.sets} × {item.repsMin}–{item.repsMax}
                        {' · '}
                        {item.weightKg !== null
                          ? `${formatKg(item.weightKg)} kg (dernier poids)`
                          : item.addedWeightKg !== null
                            ? item.addedWeightKg > 0
                              ? `poids du corps +${formatKg(item.addedWeightKg)} kg`
                              : 'poids du corps'
                            : exerciseById.get(item.exerciseId)?.trackingMode === 'bodyweight'
                              ? 'poids du corps'
                              : 'charge à définir'}
                      </span>
                      {item.reason && <span className="plan-item-reason">{item.reason}</span>}
                    </li>
                  ))}
                </ol>
                {plan.notes.length > 0 && (
                  <ul className="plan-notes">
                    {plan.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                )}
                <div className="copilot-actions">
                  <button type="button" className="btn btn-primary btn-compact" onClick={() => void startPlan(plan)}>
                    Démarrer cette séance
                  </button>
                  <button type="button" className="btn btn-ghost btn-compact" onClick={() => void savePlan(plan)}>
                    Enregistrer dans mes modèles
                  </button>
                </div>
                <p className="copilot-source">Préparée sur l’appareil avec la fatigue 72 h et les charges du Carnet · rien n’est enregistré sans validation</p>
              </div>
            )}
            {result && (actions.length > 0 || review) && (
              <div className="copilot-preview">
                <p className="copilot-source">
                  {result.source === 'gemini' ? `Interprété par Gemini (${result.model})` : 'Interprété localement'}
                  {result.notice ? ` · ${result.notice}` : ''}
                </p>
                {actions.map((action, index) => (
                  <div key={index} className="preview-action">
                    {action.kind === 'add-sets' && (
                      <>
                        <p className="copilot-title">Ajouter à la séance · {nameOf(action.exerciseId)}</p>
                        <SetDraftList exercise={exerciseById.get(action.exerciseId)} sets={action.sets} onChange={(s) => updateAction(index, { ...action, sets: s })} />
                      </>
                    )}
                    {action.kind === 'log-past-session' && (
                      <>
                        <p className="copilot-title">Séance passée à consigner</p>
                        <label className="preview-date">
                          <span>Date et heure</span>
                          <input
                            type="datetime-local"
                            value={toInputDateTime(action.startedAt)}
                            max={toInputDateTime(Date.now())}
                            onChange={(e) => {
                              const t = new Date(e.target.value).getTime();
                              if (Number.isFinite(t)) updateAction(index, { ...action, startedAt: Math.min(t, Date.now()) });
                            }}
                          />
                        </label>
                        {action.entries.map((entry, k) => (
                          <div key={k}>
                            <p className="preview-exercise">{nameOf(entry.exerciseId)}</p>
                            <SetDraftList
                              exercise={exerciseById.get(entry.exerciseId)}
                              sets={entry.sets}
                              onChange={(s) => updateAction(index, { ...action, entries: action.entries.map((x, j) => (j === k ? { ...x, sets: s } : x)) })}
                            />
                          </div>
                        ))}
                        <button
                          type="button"
                          className="btn btn-ghost btn-compact"
                          onClick={() => {
                            onEditPastSession({ startedAt: action.startedAt, title: action.title, templateId: null, entries: action.entries });
                            reset();
                            setOpen(false);
                          }}
                        >
                          Modifier dans le Carnet
                        </button>
                      </>
                    )}
                    {action.kind === 'adjust-load' && (
                      <p className="copilot-title num">
                        Ajuster · {nameOf(action.exerciseId)} :{' '}
                        {[
                          action.weightKg !== null ? `${formatKg(action.weightKg)} kg` : null,
                          action.addedWeightKg !== null ? `lest ${formatKg(action.addedWeightKg)} kg` : null,
                          action.reps !== null ? `${action.reps} réps` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                  </div>
                ))}
                {review && (
                  <div className="preview-action preview-review">
                    <p className="copilot-title">Bilan de séance</p>
                    <textarea
                      className="review-note"
                      value={review.note ?? ''}
                      onChange={(e) => setReview({ ...review, note: e.target.value || null })}
                      rows={3}
                      maxLength={1000}
                      placeholder="Note de bilan (facultative)"
                      aria-label="Note de bilan, modifiable"
                    />
                    <div className="review-row">
                      <span className="review-label">Sensation estimée</span>
                      <span className={`review-badge num${review.suggestedRpe === null ? ' review-badge--empty' : ''}`}>
                        {review.suggestedRpe === null ? 'Effort —' : `Effort ${review.suggestedRpe}/10`}
                      </span>
                    </div>
                    <div className="rpe-scale" role="group" aria-label="Sensation de 1 à 10">
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => (
                        <button
                          key={v}
                          type="button"
                          className="segment num"
                          aria-pressed={review.suggestedRpe === v}
                          onClick={() => setReview({ ...review, suggestedRpe: review.suggestedRpe === v ? null : v })}
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                    {review.extraMuscles.length > 0 && (
                      <>
                        <span className="review-label">Muscles ajoutés à la fatigue 72 h</span>
                        <div className="chip-grid" role="group" aria-label="Muscles ajoutés à la fatigue 72 h">
                          {review.extraMuscles.map((m) => (
                            <button
                              key={m}
                              type="button"
                              className="chip chip--secondary"
                              aria-pressed={reviewMuscles.includes(m)}
                              onClick={() => setReviewMuscles((list) => (list.includes(m) ? list.filter((x) => x !== m) : [...list, m]))}
                            >
                              {muscleDisplayLabel(m)}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                    {review.exerciseNotes.map((n) => (
                      <button
                        key={n.exerciseId}
                        type="button"
                        role="switch"
                        aria-checked={noteToggles[n.exerciseId] !== false}
                        className="circuit-toggle"
                        onClick={() => setNoteToggles((t) => ({ ...t, [n.exerciseId]: t[n.exerciseId] === false }))}
                      >
                        <span>
                          Note technique · {nameOf(n.exerciseId)} : « {n.note} »
                        </span>
                        <span className="switch" aria-hidden="true" />
                      </button>
                    ))}
                    {needsSessionChoice ? (
                      <div className="segmented segmented--compact" role="group" aria-label="Séance du bilan">
                        <button type="button" className="segment" aria-pressed={noSessionChoice === 'latest'} onClick={() => setNoSessionChoice('latest')}>
                          Séance du {recent?.latest ? dayFmt.format(recent.latest.startedAt) : ''}
                        </button>
                        <button type="button" className="segment" aria-pressed={noSessionChoice === 'new'} onClick={() => setNoSessionChoice('new')}>
                          Nouvelle séance
                        </button>
                      </div>
                    ) : null}
                    <p className="copilot-source">Rattaché à {reviewTarget.label}.</p>
                  </div>
                )}
                <div className="copilot-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-compact"
                    onClick={() => void commit()}
                    disabled={countSets(actions) === 0 && !actions.some((a) => a.kind === 'adjust-load') && !hasReview(review ? { ...review, extraMuscles: reviewMuscles } : null)}
                  >
                    Valider et enregistrer
                  </button>
                  <button type="button" className="btn btn-ghost btn-compact" onClick={reset}>
                    Annuler
                  </button>
                </div>
              </div>
            )}
            {feedback && (
              <p className={`copilot-feedback${feedback.kind === 'error' ? ' error' : ''}`} role="status">
                {feedback.text}
              </p>
            )}
            <p className={`copilot-badge${usesGemini ? ' copilot-badge--on' : ''}`}>
              <Sparkles size={12} aria-hidden="true" />
              {usesGemini ? 'Gemini actif · seule la phrase est envoyée' : gemini.apiKey ? 'Hors ligne : parseur local' : 'API Gemini à configurer dans Réglages'}
            </p>
            <h3 className="copilot-section">Recommandations</h3>
            {items.length === 0 ? (
              <p className="copilot-empty">{workout ? 'Rien à signaler sur les exercices de cette séance.' : 'Rien à signaler : aucun muscle en surcharge.'}</p>
            ) : (
              <ul className="copilot-items">
                {items.map((item) => (
                  <li key={item.id} className={`copilot-item copilot-item--${item.kind}`}>
                    <p className="copilot-title">{item.title}</p>
                    <p className="copilot-message num">{item.message}</p>
                    <div className="copilot-actions">
                      {decisions[item.id] === 'applied' ? (
                        <span className="copilot-applied">
                          <Check size={16} strokeWidth={3} aria-hidden="true" /> Appliqué aux séries restantes
                        </span>
                      ) : (
                        <>
                          {item.target && workout && (
                            <button type="button" className="btn btn-primary btn-compact" onClick={() => void apply(item)}>
                              Appliquer
                            </button>
                          )}
                          <button type="button" className="btn btn-ghost btn-compact" onClick={() => decide(item.id, 'dismissed')}>
                            Ignorer
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}

          </div>
        </section>
          </>,
          document.body,
        )}

      <button
        ref={fabRef}
        type="button"
        className={`copilot-fab${tucked && !open ? ' copilot-fab--tucked' : ''}${open ? ' copilot-fab--open' : ''}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={open ? 'Fermer le copilote' : `Ouvrir le copilote${pending > 0 ? ` (${pending} recommandation${pending > 1 ? 's' : ''})` : ''}`}
        onClick={toggleOpen}
      >
        {open ? <X size={22} /> : <Sparkles size={22} />}
        {!open && pending > 0 && <span className="copilot-fab-badge num">{pending}</span>}
      </button>
    </div>
  );
}
