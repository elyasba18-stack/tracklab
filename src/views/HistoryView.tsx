import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookmarkPlus, CalendarPlus, ChevronDown, LineChart, Pencil, Trash2 } from 'lucide-react';
import { openExerciseProgress } from '../utils/navigation';
import {
  deleteWorkout,
  getEffectiveBodyweight,
  getExerciseHistory,
  getExercises,
  getFinishedWorkouts,
  getSetsForWorkouts,
  getTemplates,
  getWorkoutDraft,
  saveWorkoutAsTemplate,
  setWorkoutNote,
} from '../db/database';
import { PastWorkoutEditor } from '../components/PastWorkoutEditor';
import { formatSetLine } from '../utils/cardio';
import { MuscleButton, MuscleSheet } from '../components/MuscleSheet';
import type { Exercise, PastWorkoutDraft, Workout, WorkoutSet } from '../types/workout';
import {
  completedSetCount,
  DEFAULT_BODYWEIGHT_KG,
  formatDuration,
  formatKg,
  groupSetsByExercise,
  totalVolume,
  type VolumeContext,
} from '../utils/metrics';
import { useTwoStepConfirm } from '../components/SetLoggerRow';
import { noteExcerpt } from '../utils/notes';

const dateFormatter = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

const workoutDuration = (w: Workout): string =>
  formatDuration(((w.endedAt ?? w.startedAt) - w.startedAt) / 1000);

interface HistoryViewProps {
  onStartWorkout: () => void;
  /** Séance passée proposée par le copilote, à ouvrir dans le formulaire. */
  pastDraft: PastWorkoutDraft | null;
  onPastDraftConsumed: () => void;
}

/** Carnet (V7, ex-Historique) : séances passées, filtre par exercice, saisie rétroactive. */
/** Note de bilan d'une séance (V9) : affichée dans le détail, modifiable à la main. */
function SessionNote({ workoutId, note }: { workoutId: string; note: string | null }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note ?? '');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!editing) setDraft(note ?? '');
  }, [note, editing]);

  if (editing) {
    return (
      <div className="session-note session-note--edit">
        <span className="session-note-label">Note de bilan</span>
        <textarea
          className="review-note"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={4}
          maxLength={1000}
          placeholder="Ressentis, fatigue, douleurs, énergie…"
          aria-label="Note de bilan de la séance"
          autoFocus
        />
        {error && (
          <p className="section-note error" role="alert">
            {error}
          </p>
        )}
        <div className="button-row">
          <button type="button" className="btn btn-ghost" onClick={() => setEditing(false)}>
            Annuler
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              void setWorkoutNote(workoutId, draft).then(
                () => setEditing(false),
                (err: unknown) => setError(err instanceof Error ? err.message : 'Note non enregistrée.'),
              )
            }
          >
            Enregistrer la note
          </button>
        </div>
      </div>
    );
  }
  if (!note) {
    return (
      <button type="button" className="btn btn-ghost btn-block" onClick={() => setEditing(true)}>
        <Pencil size={18} aria-hidden="true" />
        Ajouter une note de bilan
      </button>
    );
  }
  return (
    <div className="session-note">
      <span className="session-note-label">Bilan</span>
      <p className="session-note-text">{note}</p>
      <button type="button" className="btn btn-ghost btn-compact session-note-edit" onClick={() => setEditing(true)}>
        <Pencil size={16} aria-hidden="true" />
        Modifier la note
      </button>
    </div>
  );
}

export function HistoryView({ onStartWorkout, pastDraft, onPastDraftConsumed }: HistoryViewProps) {
  const templates = useLiveQuery(getTemplates, []);
  const [editor, setEditor] = useState<{ draft: PastWorkoutDraft | null; editingId?: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [muscleSheet, setMuscleSheet] = useState<{ workoutId: string; exerciseId: string; name: string } | null>(null);

  useEffect(() => {
    if (!pastDraft) return;
    setEditor({ draft: pastDraft });
    onPastDraftConsumed();
  }, [pastDraft, onPastDraftConsumed]);

  const [filter, setFilter] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const deleteConfirm = useTwoStepConfirm();

  const exercises = useLiveQuery(getExercises, []);
  const data = useLiveQuery(async () => {
    const workouts = await getFinishedWorkouts();
    const sets = await getSetsForWorkouts(workouts.map((w) => w.id));
    return { workouts, sets };
  }, []);
  const exerciseHistory = useLiveQuery(async () => (filter ? getExerciseHistory(filter) : []), [filter]);

  const exerciseById = useMemo(() => new Map((exercises ?? []).map((e) => [e.id, e])), [exercises]);
  const bodyweightKg = useLiveQuery(getEffectiveBodyweight, []) ?? DEFAULT_BODYWEIGHT_KG;
  const volumeCtx: VolumeContext = useMemo(
    () => ({ modeOf: (id: string) => exerciseById.get(id)?.trackingMode ?? 'weighted', bodyweightKg }),
    [exerciseById, bodyweightKg],
  );
  const [savedTemplateFor, setSavedTemplateFor] = useState<string | null>(null);

  const setsByWorkout = useMemo(() => {
    const map = new Map<string, WorkoutSet[]>();
    for (const s of data?.sets ?? []) {
      const list = map.get(s.workoutId);
      if (list) list.push(s);
      else map.set(s.workoutId, [s]);
    }
    return map;
  }, [data]);

  const usedExercises = useMemo(() => {
    const used = new Set((data?.sets ?? []).map((s) => s.exerciseId));
    return (exercises ?? []).filter((e) => used.has(e.id));
  }, [data, exercises]);

  const toggleOpen = (id: string) => {
    deleteConfirm.reset();
    setSavedTemplateFor(null);
    setOpenId((current) => (current === id ? null : id));
  };

  const filteredExercise: Exercise | undefined = filter ? exerciseById.get(filter) : undefined;

  return (
    <section className="view">
      <header className="view-header">
        <h1 className="title">Carnet</h1>
      </header>

      <button type="button" className="btn btn-glass btn-block" onClick={() => setEditor({ draft: null })} disabled={!exercises}>
        <CalendarPlus size={20} aria-hidden="true" />
        Consigner une séance
      </button>
      {notice && (
        <p className="section-note copilot-feedback" role="status">
          {notice}
        </p>
      )}

      {usedExercises.length > 0 && (
        <label className="section">
          <span className="section-title">Filtrer par exercice</span>
          <select className="select" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">Toutes les séances</option>
            {usedExercises.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {data && data.workouts.length === 0 && (
        <div className="panel empty">
          <p className="empty-title">Pas encore d'historique</p>
          <p className="muted">Vos séances terminées apparaîtront ici, avec leurs séries et leur volume.</p>
          <button type="button" className="btn btn-primary btn-block" onClick={onStartWorkout}>
            Démarrer une séance
          </button>
        </div>
      )}

      {filteredExercise && (
        <button type="button" className="btn btn-ghost btn-block" onClick={() => openExerciseProgress(filteredExercise.id)}>
          <LineChart size={18} aria-hidden="true" />
          Courbe de progression · {filteredExercise.name}
        </button>
      )}
      {filteredExercise && (
        <ul className="panel list">
          {(exerciseHistory ?? []).map(({ workout, sets }) => (
            <li key={workout.id} className="list-row list-row--static">
              <span className="list-row-main">
                <span className="list-row-title">{dateFormatter.format(workout.startedAt)}</span>
                <span className="list-row-sub num wrap">
                  {sets.map((s) => formatSetLine(s, filteredExercise)).join(' · ')}
                </span>
              </span>
              {totalVolume(sets, volumeCtx) > 0 && (
                <span className="list-row-value num">{formatKg(totalVolume(sets, volumeCtx))} kg</span>
              )}
            </li>
          ))}
        </ul>
      )}

      {!filter && data && data.workouts.length > 0 && (
        <ul className="panel list">
          {data.workouts.map((workout) => {
            const sets = setsByWorkout.get(workout.id) ?? [];
            const groups = groupSetsByExercise(sets);
            const isOpen = openId === workout.id;
            const names = groups.map((g) => exerciseById.get(g.exerciseId)?.name ?? '?').join(', ');
            return (
              <li key={workout.id}>
                <button type="button" className="list-row" aria-expanded={isOpen} onClick={() => toggleOpen(workout.id)}>
                  <span className="list-row-main">
                    <span className="list-row-title">
                      {dateFormatter.format(workout.startedAt)}
                      {workout.title ? <span className="muted"> · {workout.title}</span> : null}
                    </span>
                    <span className="list-row-sub num">
                      {workoutDuration(workout)} · {completedSetCount(sets)} série{completedSetCount(sets) > 1 ? 's' : ''}
                      {names ? ` · ${names}` : ''}
                    </span>
                    {noteExcerpt(workout.sessionNote) && <span className="list-row-note">« {noteExcerpt(workout.sessionNote)} »</span>}
                  </span>
                  <span className="list-row-value num">{formatKg(totalVolume(sets, volumeCtx))} kg</span>
                  <ChevronDown size={20} className={`chevron${isOpen ? ' chevron--open' : ''}`} aria-hidden="true" />
                </button>
                {isOpen && (
                  <div className="history-detail">
                    {groups.map((g) => {
                      const ex = exerciseById.get(g.exerciseId);
                      return (
                        <div key={g.exerciseId} className="history-ex history-ex--tool">
                          <span className="history-ex-text">
                            <span className="history-ex-name">{ex?.name ?? 'Exercice inconnu'}</span>
                            <span className="muted num">
                              {g.sets.map((s) => formatSetLine(s, ex)).join(' · ')}
                            </span>
                            {workout.muscleOverrides?.[g.exerciseId] && <span className="history-ex-note">Muscles ajustés pour cette séance</span>}
                          </span>
                          {ex && (
                            <MuscleButton
                              exerciseName={ex.name}
                              onOpen={() => setMuscleSheet({ workoutId: workout.id, exerciseId: ex.id, name: ex.name })}
                            />
                          )}
                        </div>
                      );
                    })}
                    <SessionNote workoutId={workout.id} note={workout.sessionNote ?? null} />
                    {workout.sessionRpe !== null && (
                      <p className="muted num">Effort de la séance : {workout.sessionRpe}/10</p>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary btn-block"
                      onClick={() =>
                        void getWorkoutDraft(workout.id).then((draft) => {
                          if (draft) setEditor({ draft, editingId: workout.id });
                        })
                      }
                    >
                      <Pencil size={18} aria-hidden="true" />
                      Modifier la séance
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-block"
                      disabled={savedTemplateFor === workout.id}
                      onClick={() => void saveWorkoutAsTemplate(workout.id).then(() => setSavedTemplateFor(workout.id))}
                    >
                      <BookmarkPlus size={18} />
                      {savedTemplateFor === workout.id ? 'Modèle enregistré' : 'Enregistrer comme modèle'}
                    </button>
                    <button
                      type="button"
                      className={`btn btn-block ${deleteConfirm.armed ? 'btn-danger-solid' : 'btn-danger'}`}
                      onClick={() => deleteConfirm.trigger(() => void deleteWorkout(workout.id))}
                    >
                      <Trash2 size={18} />
                      {deleteConfirm.armed ? 'Confirmer la suppression' : 'Supprimer la séance'}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {muscleSheet && (
        <MuscleSheet
          workoutId={muscleSheet.workoutId}
          exerciseId={muscleSheet.exerciseId}
          exerciseName={muscleSheet.name}
          onClose={(message) => {
            setMuscleSheet(null);
            if (message) setNotice(message);
          }}
        />
      )}
      {editor && exercises && (
        <PastWorkoutEditor
          initial={editor.draft}
          editingId={editor.editingId ?? null}
          exercises={exercises}
          templates={templates ?? []}
          onClose={() => setEditor(null)}
          onSaved={(message) => {
            setEditor(null);
            setNotice(message);
          }}
        />
      )}
    </section>
  );
}
