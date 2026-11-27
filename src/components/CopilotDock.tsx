import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { classifySpeechError, getSpeechRecognition, joinTranscript, type SpeechRecognitionLike } from '../dictation';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowUp, Check, Mic, MicOff, Sparkles, X } from 'lucide-react';
import { addSet, getActiveWorkout, getSetsForWorkout, logPastWorkout, startWorkout, updateSet } from '../db/database';
import type { PastWorkoutDraft, WorkoutSet } from '../types/workout';
import { SetDraftList } from './SetDraftEditor';
import { copilotReadonlyAdapter } from '../copilot/readonly-adapter';
import {
  buildSessionSuggestions,
  buildTemplateWarnings,
  planSuggestion,
  summarizeFatigueWarnings,
  type CopilotSuggestion,
} from '../copilot/analyzer';
import { NL_EXAMPLE } from '../copilot/nlParser';
import { interpretCommand } from '../copilot/gemini-parser';
import { countSets, type InterpretResult, type ParsedWorkoutAction } from '../copilot/actions';
import { useGeminiConfig, useOnline } from '../geminiConfig';
import { formatKg } from '../utils/metrics';

/**
 * Copilote (V6.1 → V7) : bouton flottant Liquid Glass + panneau qui s'ouvre vers le haut.
 *
 * Le copilote (src/copilot/) ne fait que LIRE et PROPOSER. Les écritures de ce composant
 * (pré-remplir, ajouter des séries, consigner une séance passée) ne partent que d'un clic
 * explicite sur « Appliquer » ou « Valider et enregistrer ».
 */

type Decision = 'applied' | 'dismissed';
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
function useDictation(onText: (text: string) => void, onFallback: () => void) {
  const [listening, setListening] = useState(false);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const callbacks = useRef({ onText, onFallback });
  callbacks.current = { onText, onFallback };
  useEffect(() => () => recognition.current?.abort?.(), []);

  const stop = () => {
    recognition.current?.stop();
  };

  /** Lance l'écoute ; renvoie `false` si elle n'a pas pu démarrer. */
  const start = (): boolean => {
    if (!SpeechRecognitionImpl) return false;
    recognition.current?.abort?.();
    let heard = false;
    try {
      const r = new SpeechRecognitionImpl();
      r.lang = 'fr-FR';
      r.interimResults = true;
      r.continuous = false;
      r.onresult = (event) => {
        heard = true;
        callbacks.current.onText(joinTranscript(event.results));
      };
      r.onerror = (event) => {
        if (classifySpeechError(event.error) === 'denied') micDenied = true;
      };
      r.onend = () => {
        if (recognition.current === r) recognition.current = null;
        setListening(false);
        if (!heard) callbacks.current.onFallback();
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

  return { supported: Boolean(SpeechRecognitionImpl), listening, start, stop, toggle };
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
}

export function CopilotDock({ tucked, tab, onEditPastSession }: CopilotDockProps) {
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
  const [result, setResult] = useState<InterpretResult | null>(null);
  const [actions, setActions] = useState<ParsedWorkoutAction[]>([]);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const dictation = useDictation(
    (heard) => {
      setText(heard);
      reset();
    },
    () => setFocusTick((n) => n + 1), // repli silencieux : saisie au clavier
  );
  const usesGemini = Boolean(gemini.apiKey) && online;

  useEffect(() => setOpen(false), [tab]);
  // Fermeture : l'écoute s'arrête avec la barre.
  useEffect(() => {
    if (!open) dictation.stop();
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
    if (!text.trim() || busy) return;
    setBusy(true);
    setFeedback(null);
    const interpreted = await interpretCommand(text, { apiKey: gemini.apiKey, model: gemini.model, online, exercises: exercises ?? [] });
    setResult(interpreted);
    setActions(interpreted.actions);
    if (interpreted.error) setFeedback({ kind: 'error', text: interpreted.error });
    setBusy(false);
  }

  function reset() {
    setResult(null);
    setActions([]);
  }

  /** « Valider et enregistrer » : seule écriture de la saisie en langage naturel. */
  async function commit() {
    let added = 0;
    let logged = 0;
    let adjusted = 0;
    const errors: string[] = [];
    for (const action of actions) {
      if (action.kind === 'add-sets' && action.sets.length > 0) {
        const target = (await getActiveWorkout()) ?? (await startWorkout());
        for (const draft of action.sets) {
          const set = await addSet(target.id, action.exerciseId, draft);
          if (draft.rpe !== null) await updateSet(set.id, { rpe: draft.rpe });
          added++;
        }
      } else if (action.kind === 'log-past-session') {
        try {
          await logPastWorkout({ startedAt: action.startedAt, title: action.title, templateId: null, entries: action.entries });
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
    const parts = [
      added > 0 ? `${added} série${added > 1 ? 's' : ''} ajoutée${added > 1 ? 's' : ''} à la séance (à valider)` : null,
      logged > 0 ? `${logged} séance${logged > 1 ? 's' : ''} consignée${logged > 1 ? 's' : ''} dans le Carnet` : null,
      adjusted > 0 ? `${adjusted} série${adjusted > 1 ? 's' : ''} ajustée${adjusted > 1 ? 's' : ''}` : null,
    ].filter(Boolean);
    setFeedback(errors.length > 0 && parts.length === 0 ? { kind: 'error', text: errors.join(' ') } : { kind: 'ok', text: `${parts.join(' · ')}.${errors.length ? ` ${errors.join(' ')}` : ''}` });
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
              <Sparkles size={18} className="copilot-island-icon" aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  reset();
                }}
                placeholder={dictation.listening ? 'Je vous écoute…' : NL_EXAMPLE}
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
              {usesGemini ? `Gemini · ${gemini.model} · validation obligatoire` : online ? 'Analyse locale · clé non configurée' : 'Hors ligne · analyse locale'}
            </p>
            {busy && <p className="copilot-empty">{usesGemini ? 'Gemini analyse la phrase…' : 'Analyse…'}</p>}
            {result && actions.length > 0 && (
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
                          action.reps !== null ? `${action.reps} reps` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                  </div>
                ))}
                <div className="copilot-actions">
                  <button type="button" className="btn btn-primary btn-compact" onClick={() => void commit()} disabled={countSets(actions) === 0 && !actions.some((a) => a.kind === 'adjust-load')}>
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
