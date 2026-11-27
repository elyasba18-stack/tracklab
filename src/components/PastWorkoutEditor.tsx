import { useState } from 'react';
import { ChevronLeft, Plus, Trash2 } from 'lucide-react';
import { addExercise, logPastWorkout } from '../db/database';
import { DEFAULT_MODE_BY_CATEGORY } from '../db/seed';
import type { Exercise, ExerciseCategory, PastWorkoutDraft, SetDraft, WorkoutTemplate } from '../types/workout';
import { ExercisePicker } from './ExercisePicker';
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

interface PastWorkoutEditorProps {
  initial: PastWorkoutDraft | null;
  exercises: readonly Exercise[];
  templates: readonly WorkoutTemplate[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

export function PastWorkoutEditor({ initial, exercises, templates, onClose, onSaved }: PastWorkoutEditorProps) {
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
  const [error, setError] = useState<string | null>(null);

  const addEntry = (exercise: Exercise) => {
    const draft = emptyDraft();
    if (exercise.trackingMode === 'timed') draft.durationSec = exercise.tracksDistance ? 0 : 30;
    else draft.reps = 10;
    setEntries((list) => [...list, { exerciseId: exercise.id, sets: [draft] }]);
    setPicking(false);
  };

  async function save() {
    try {
      const workout = await logPastWorkout({ startedAt, title: title.trim() || null, templateId, entries });
      const total = entries.reduce((n, e) => n + e.sets.length, 0);
      onSaved(`Séance du ${new Date(workout.startedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })} consignée : ${total} série${total > 1 ? 's' : ''}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Séance non enregistrée.');
    }
  }

  if (picking) {
    return (
      <ExercisePicker
        exercises={exercises}
        onClose={() => setPicking(false)}
        onPick={addEntry}
        onCreate={(name: string, category: ExerciseCategory) =>
          void addExercise({ name, category, muscles: [], trackingMode: DEFAULT_MODE_BY_CATEGORY[category] }).then(addEntry)
        }
      />
    );
  }

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Consigner une séance">
      <div className="sheet-head">
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fermer sans enregistrer">
          <ChevronLeft size={24} />
        </button>
        <h2 className="sheet-title">Consigner une séance</h2>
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
          <input className="text-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex. Séance jambes au parc" maxLength={80} />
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

        {error && <p className="section-note error" role="alert">{error}</p>}
        <button type="button" className="btn btn-primary btn-block" onClick={() => void save()}>
          Valider et enregistrer
        </button>
      </div>
    </div>
  );
}
