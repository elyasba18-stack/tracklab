import { useState } from 'react';
import { ChevronLeft, Plus, Trash2 } from 'lucide-react';
import { getLastPerformance, logPastWorkout, updatePastWorkout } from '../db/database';
import { prefillFromLastSession } from '../utils/sessionAids';
import type { Exercise, PastWorkoutDraft, SetDraft, WorkoutTemplate } from '../types/workout';
import { ExercisePicker } from './ExercisePicker';
import { MuscleButton, MuscleSheet } from './MuscleSheet';
import { emptyDraft, SetDraftList } from './SetDraftEditor';

/**
 * « Consigner une séance » (Carnet, V7) : enregistre une séance déjà faite, sans chrono.
 * Peut être pré-rempli par le copilote ; rien n'est écrit avant « Valider et enregistrer ».
 */

const pad = (n: number) => String(n).padStart(2, '0');
const toInput = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Séries pré-remplies depuis les cibles d'un modèle (charges à compléter). */
function draftsFromTemplate(template: WorkoutTemplate, byId: ReadonlyMap<string, Exercise>): PastWorkoutDraft['entries'] {
  return template.items
    .filter((item) => byId.has(item.exerciseId))
    .map((item) => ({
      exerciseId: item.exerciseId,
      sets: Array.from({ length: item.sets }, (): SetDraft => ({
        ...emptyDraft(),
        reps: item.repsMax ?? item.repsMin ?? 0,
        durationSec: item.durationSec ?? 0,
        distanceMeters: item.distanceMeters,
      })),
    }));
}

const RPE_SCALE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

interface PastWorkoutEditorProps {
  initial: PastWorkoutDraft | null;
  /** Séance existante à modifier (V8) ; absente pour consigner une nouvelle séance. */
  editingId?: string | null;
  exercises: readonly Exercise[];
  templates: readonly WorkoutTemplate[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

export function PastWorkoutEditor({ initial, editingId = null, exercises, templates, onClose, onSaved }: PastWorkoutEditorProps) {
  const byId = new Map(exercises.map((e) => [e.id, e]));
  const [startedAt, setStartedAt] = useState(() => {
    if (initial) return initial.startedAt;
    const d = new Date();
    d.setSeconds(0, 0);
    return d.getTime();
  });
  const [title, setTitle] = useState(initial?.title ?? '');
  const [templateId, setTemplateId] = useState<string | null>(initial?.templateId ?? null);
  const [entries, setEntries] = useState<PastWorkoutDraft['entries']>(initial?.entries.map((e) => ({ ...e, sets: e.sets.map((s) => ({ ...s })) })) ?? []);
  const [picking, setPicking] = useState(false);
  const [sessionRpe, setSessionRpe] = useState<number | null>(initial?.sessionRpe ?? null);
  const [error, setError] = useState<string | null>(null);
  const [muscleSheet, setMuscleSheet] = useState<{ exerciseId: string; name: string } | null>(null);

  const addEntry = async (exercise: Exercise) => {
    setPicking(false);
    const draft = emptyDraft();
    // V12.1 : exercice déjà pratiqué → valeurs de sa dernière séance (à ajuster).
    const last = prefillFromLastSession(await getLastPerformance(exercise.id, editingId ?? undefined), exercise.trackingMode);
    if (last) Object.assign(draft, last);
    else if (exercise.trackingMode === 'timed') draft.durationSec = exercise.tracksDistance ? 0 : 30;
    else draft.reps = 10;
    setEntries((list) => [...list, { exerciseId: exercise.id, sets: [draft] }]);
  };

  async function save() {
    try {
      const draft = { startedAt, title: title.trim() || null, templateId, entries, sessionRpe };
      const workout = editingId ? await updatePastWorkout(editingId, draft) : await logPastWorkout(draft);
      const total = entries.reduce((n, e) => n + e.sets.length, 0);
      const day = new Date(workout.startedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
      onSaved(`Séance du ${day} ${editingId ? 'modifiée' : 'consignée'} : ${total} série${total > 1 ? 's' : ''}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Séance non enregistrée.');
    }
  }

  if (picking) {
    return (
      <ExercisePicker
        exercises={exercises}
        onClose={() => setPicking(false)}
        onPick={(e) => void addEntry(e)}
      />
    );
  }

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label={editingId ? 'Modifier la séance' : 'Consigner une séance'}>
      <div className="sheet-head">
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fermer sans enregistrer">
          <ChevronLeft size={24} />
        </button>
        <h2 className="sheet-title">{editingId ? 'Modifier la séance' : 'Consigner une séance'}</h2>
      </div>

      <div className="sheet-body">
        <label className="section">
          <span className="section-title">Date et heure</span>
          <input
            className="text-input num"
            type="datetime-local"
            value={toInput(startedAt)}
            max={toInput(Date.now())}
            onChange={(e) => {
              const t = new Date(e.target.value).getTime();
              if (Number.isFinite(t)) setStartedAt(t);
            }}
          />
        </label>

        <label className="section">
          <span className="section-title">Modèle (facultatif)</span>
          <select
            className="select"
            value={templateId ?? ''}
            onChange={(e) => {
              const id = e.target.value || null;
              setTemplateId(id);
              const template = templates.find((t) => t.id === id);
              if (template) {
                if (!title.trim()) setTitle(template.name);
                if (entries.length === 0) setEntries(draftsFromTemplate(template, byId));
              }
            }}
          >
            <option value="">Aucun</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>

        <label className="section">
          <span className="section-title">Titre</span>
          <input className="text-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Titre de la séance (facultatif)" maxLength={80} />
        </label>

        <div className="section">
          <span className="section-title">Exercices et séries</span>
          {entries.length === 0 && <p className="section-note">Ajoutez un exercice, ou choisissez un modèle pour pré-remplir la séance.</p>}
          {entries.map((entry, index) => {
            const exercise = byId.get(entry.exerciseId);
            return (
              <div key={`${entry.exerciseId}-${index}`} className="panel panel-pad editor-entry">
                <div className="editor-item-head">
                  <span className="editor-item-name">{exercise?.name ?? 'Exercice inconnu'}</span>
                  {editingId && exercise && (
                    <MuscleButton exerciseName={exercise.name} onOpen={() => setMuscleSheet({ exerciseId: exercise.id, name: exercise.name })} />
                  )}
                  <button type="button" className="icon-btn icon-btn--plain" onClick={() => setEntries((l) => l.filter((_, i) => i !== index))} aria-label="Retirer l'exercice">
                    <Trash2 size={18} />
                  </button>
                </div>
                <SetDraftList
                  exercise={exercise}
                  sets={entry.sets}
                  showRpe
                  allowAdd
                  onChange={(sets) => setEntries((l) => l.map((e, i) => (i === index ? { ...e, sets } : e)))}
                />
              </div>
            );
          })}
          <button type="button" className="btn btn-ghost btn-block" onClick={() => setPicking(true)}>
            <Plus size={20} aria-hidden="true" /> Ajouter un exercice
          </button>
        </div>

        <div className="section">
          <span className="section-title">Effort de la séance (facultatif) · 1 = très facile · 10 = effort max</span>
          <div className="rpe-scale" role="group" aria-label="Effort de la séance, de 1 (très facile) à 10 (effort max)">
            {RPE_SCALE.map((v) => (
              <button key={v} type="button" className="segment num" aria-pressed={sessionRpe === v} onClick={() => setSessionRpe(sessionRpe === v ? null : v)}>
                {v}
              </button>
            ))}
          </div>
        </div>

        {error && <p className="section-note error" role="alert">{error}</p>}
        {editingId && muscleSheet && (
          <MuscleSheet workoutId={editingId} exerciseId={muscleSheet.exerciseId} exerciseName={muscleSheet.name} onClose={() => setMuscleSheet(null)} />
        )}
        <button type="button" className="btn btn-primary btn-block" onClick={() => void save()}>
          Valider et enregistrer
        </button>
      </div>
    </div>
  );
}
