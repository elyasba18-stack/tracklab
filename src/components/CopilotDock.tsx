import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowUp, Check, Sparkles, X } from 'lucide-react';
import { addSet, getActiveWorkout, getSetsForWorkout, startWorkout, updateSet } from '../db/database';
import type { WorkoutSet } from '../types/workout';
import { copilotReadonlyAdapter } from '../copilot/readonly-adapter';
import {
  buildSessionSuggestions,
  buildTemplateWarnings,
  planSuggestion,
  summarizeFatigueWarnings,
  type CopilotSuggestion,
} from '../copilot/analyzer';
import { NL_EXAMPLE, parseWorkoutCommand, type ParsedCommand } from '../copilot/nlParser';

/**
 * Copilote (V6.1) : bouton flottant Liquid Glass + panneau qui s'ouvre vers le haut.
 *
 * Le copilote (src/copilot/) ne fait que LIRE et PROPOSER. Les seules écritures de ce
 * composant (pré-remplir des séries, en ajouter) sont déclenchées par un clic explicite
 * sur « Appliquer » ou « Ajouter » : aucune écriture automatique dans IndexedDB.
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

/** Décisions de l'utilisateur (Appliqué / Ignoré), mémorisées par séance (ou hors séance). */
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

interface CopilotDockProps {
  /** Défilement vers le bas en cours : le bouton se range en languette sur le bord droit. */
  tucked: boolean;
  /** Onglet affiché : le panneau se ferme quand on change d'onglet. */
  tab: string;
}

export function CopilotDock({ tucked, tab }: CopilotDockProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const fabRef = useRef<HTMLButtonElement>(null);

  const workout = useLiveQuery(async () => (await getActiveWorkout()) ?? null, []);
  const sets = useLiveQuery(async () => (workout ? getSetsForWorkout(workout.id) : EMPTY_SETS), [workout?.id]) ?? EMPTY_SETS;
  const exerciseKey = [...new Set(sets.map((s) => s.exerciseId))].join('|');
  const sessionSuggestions = useLiveQuery(
    async () => (exerciseKey ? buildSessionSuggestions(copilotReadonlyAdapter, exerciseKey.split('|')) : []),
    [exerciseKey],
  );
  // Hors séance : alerte de fatigue avant de choisir un modèle (une seule carte).
  const fatigue = useLiveQuery(async () => {
    if (workout) return null;
    const [warnings, templates] = await Promise.all([
      buildTemplateWarnings(copilotReadonlyAdapter),
      copilotReadonlyAdapter.listTemplates(),
    ]);
    return summarizeFatigueWarnings(warnings, templates);
  }, [workout?.id, workout === null]);
  const exercises = useLiveQuery(() => copilotReadonlyAdapter.listExercises(), []);

  const { decisions, decide } = useDecisions(workout?.id ?? 'idle');
  const items = useMemo(
    () => [...(sessionSuggestions ?? []), ...(fatigue ? [fatigue] : [])].filter((s) => decisions[s.id] !== 'dismissed'),
    [sessionSuggestions, fatigue, decisions],
  );
  const pending = items.filter((s) => decisions[s.id] !== 'applied').length;

  // Saisie rapide (parseur local)
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<ParsedCommand | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => setOpen(false), [tab]);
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

  /** Clic « Appliquer » : pré-remplit les séries non validées de l'exercice concerné. */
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

  function analyse(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    const result = parseWorkoutCommand(text, exercises ?? []);
    if (result.ok) setParsed(result.command);
    else {
      setParsed(null);
      setFeedback({ kind: 'error', text: result.error });
    }
  }

  /** Clic « Ajouter » : crée les séries (non validées) dans la séance en cours ou une nouvelle. */
  async function addParsed(command: ParsedCommand) {
    const target = workout ?? (await startWorkout());
    for (let i = 0; i < command.sets; i++) {
      const set = await addSet(target.id, command.exercise.id, command.values);
      if (command.rpe !== null) await updateSet(set.id, { rpe: command.rpe });
    }
    setParsed(null);
    setText('');
    setFeedback({
      kind: 'ok',
      text: `${command.sets} série${command.sets > 1 ? 's' : ''} ajoutée${command.sets > 1 ? 's' : ''} à la séance : validez-les au fil de l'effort.`,
    });
  }

  return (
    <div className="copilot-dock">
      {open && <button type="button" className="copilot-backdrop" aria-label="Fermer le copilote" onClick={() => setOpen(false)} />}

      {open && (
        <section id={panelId} className="copilot-panel" role="dialog" aria-label="Copilote">
          <header className="copilot-panel-head">
            <div className="copilot-panel-title">
              <Sparkles size={18} aria-hidden="true" />
              <div>
                <h2>Copilote</h2>
                <p>Analyse locale · hors ligne · lecture seule</p>
              </div>
            </div>
            <button type="button" className="icon-btn icon-btn--plain" onClick={() => setOpen(false)} aria-label="Fermer">
              <X size={20} />
            </button>
          </header>

          <div className="copilot-panel-body">
            <h3 className="copilot-section">Recommandations</h3>
            {items.length === 0 ? (
              <p className="copilot-empty">
                {workout ? 'Rien à signaler sur les exercices de cette séance.' : 'Rien à signaler : aucun muscle en surcharge.'}
              </p>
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

            <h3 className="copilot-section">Saisie rapide</h3>
            <form className="copilot-input" onSubmit={analyse}>
              <input
                type="text"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setParsed(null);
                }}
                placeholder={NL_EXAMPLE}
                aria-label="Décrire des séries en langage naturel"
                enterKeyHint="send"
                autoComplete="off"
              />
              <button type="submit" className="copilot-send" aria-label="Analyser" disabled={text.trim() === ''}>
                <ArrowUp size={20} strokeWidth={2.5} />
              </button>
            </form>

            {parsed && (
              <div className="copilot-preview">
                <p className="copilot-message num">{parsed.summary}</p>
                <div className="copilot-actions">
                  <button type="button" className="btn btn-primary btn-compact" onClick={() => void addParsed(parsed)}>
                    {workout ? 'Ajouter à la séance' : 'Démarrer et ajouter'}
                  </button>
                  <button type="button" className="btn btn-ghost btn-compact" onClick={() => setParsed(null)}>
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
            <p className="copilot-badge">
              <Sparkles size={12} aria-hidden="true" /> API Gemini prête à configurer dans Réglages · désactivée
            </p>
          </div>
        </section>
      )}

      <button
        ref={fabRef}
        type="button"
        className={`copilot-fab${tucked && !open ? ' copilot-fab--tucked' : ''}${open ? ' copilot-fab--open' : ''}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-label={open ? 'Fermer le copilote' : `Ouvrir le copilote${pending > 0 ? ` (${pending} recommandation${pending > 1 ? 's' : ''})` : ''}`}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? <X size={22} /> : <Sparkles size={22} />}
        {!open && pending > 0 && <span className="copilot-fab-badge num">{pending}</span>}
      </button>
    </div>
  );
}
