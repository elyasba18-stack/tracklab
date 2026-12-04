import { lazy, Suspense, useCallback, useEffect, useState, type CSSProperties } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Activity, BookOpen, Dumbbell, Map as MapIcon, Settings as SettingsIcon, TrendingUp, X, type LucideIcon } from 'lucide-react';
import type { PastWorkoutDraft } from './types/workout';
import { DEFAULT_SETTINGS, discardStaleEmptyWorkout, syncSeedExercises, syncSeedTemplates, getActiveWorkout, getSettings } from './db/database';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RestTimer } from './components/RestTimer';
import { CopilotDock } from './components/CopilotDock';
import { UpdatePill } from './components/UpdatePill';
import { WorkoutActiveView } from './views/WorkoutActiveView';
import { HistoryView } from './views/HistoryView';
import { useRun } from './runTracker';
import { OPEN_PROGRESS_EVENT } from './utils/navigation';

// Parcours + Leaflet chargés à la demande (chunk séparé, précaché pour le hors-ligne).
const RouteView = lazy(() => import('./views/RouteView').then((m) => ({ default: m.RouteView })));
// V10.1.1 : écrans secondaires chargés à la demande (bundle principal < 500 Ko, tous précachés).
const AnatomyView = lazy(() => import('./views/AnatomyView').then((m) => ({ default: m.AnatomyView })));
const ProgressionView = lazy(() => import('./views/ProgressionView').then((m) => ({ default: m.ProgressionView })));
const SettingsView = lazy(() => import('./views/SettingsView').then((m) => ({ default: m.SettingsView })));
const loading = (label: string) => <section className="view" aria-busy="true" aria-label={`Chargement : ${label}`} />;

/** Onglets de la pilule (V8). Réglages vit à part, en haut à gauche. */
type Tab = 'workout' | 'route' | 'anatomy' | 'progression' | 'journal';
type Screen = Tab | 'settings';

const TABS: ReadonlyArray<{ id: Tab; label: string; Icon: LucideIcon }> = [
  { id: 'workout', label: 'Séance', Icon: Dumbbell },
  { id: 'route', label: 'Parcours', Icon: MapIcon },
  // V11.2 : l'onglet « Anatomie » devient « Corps » (identifiant interne `anatomy` conservé).
  { id: 'anatomy', label: 'Corps', Icon: Activity },
  { id: 'progression', label: 'Progression', Icon: TrendingUp },
  { id: 'journal', label: 'Carnet', Icon: BookOpen },
];

/**
 * Barre minimisée pendant un défilement vers le bas (plein écran OLED pour le contenu),
 * rétablie au moindre défilement vers le haut, en haut et en bas de page
 * (HIG, tab-bars.md › Phone : la barre se minimise mais ne disparaît jamais).
 */
function useScrollMinimize(resetKey: string): [boolean, (value: boolean) => void] {
  const [minimized, setMinimized] = useState(false);

  useEffect(() => {
    let last = window.scrollY;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const y = window.scrollY;
        const delta = y - last;
        last = y;
        const atTop = y < 24;
        const atBottom = y + window.innerHeight >= document.documentElement.scrollHeight - 24;
        if (atTop || atBottom || delta < -1) setMinimized(false);
        else if (delta > 6) setMinimized(true);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => setMinimized(false), [resetKey]);
  return [minimized, setMinimized];
}

export default function App() {
  const [tab, setTab] = useState<Tab>('workout');
  const [screen, setScreen] = useState<Screen>('workout');
  const settings = useLiveQuery(getSettings, []) ?? DEFAULT_SETTINGS;
  const hasActiveWorkout = useLiveQuery(async () => Boolean(await getActiveWorkout()), []) ?? false;
  const run = useRun();
  const runActive = run.phase === 'running' || run.phase === 'paused';
  const [minimized, setMinimized] = useScrollMinimize(screen);
  const [pastDraft, setPastDraft] = useState<PastWorkoutDraft | null>(null);
  const clearPastDraft = useCallback(() => setPastDraft(null), []);
  // V13 : courbe de progression d'un exercice ouverte depuis le Carnet ou Corps.
  const [progressExercise, setProgressExercise] = useState<{ id: string; at: number } | null>(null);
  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      if (typeof id !== 'string') return;
      setProgressExercise({ id, at: Date.now() });
      setTab('progression');
      setScreen('progression');
      window.scrollTo({ top: 0 });
    };
    window.addEventListener(OPEN_PROGRESS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PROGRESS_EVENT, onOpen);
  }, []);

  useEffect(() => {
    void syncSeedExercises().then(() => syncSeedTemplates());
    void discardStaleEmptyWorkout().catch(() => false);
  }, []);

  const selectTab = (next: Tab) => {
    setTab(next);
    setScreen(next);
    window.scrollTo({ top: 0 });
  };
  const inSettings = screen === 'settings';
  const toggleSettings = () => {
    setScreen(inSettings ? tab : 'settings');
    window.scrollTo({ top: 0 });
  };

  const activeIndex = Math.max(0, TABS.findIndex((t) => t.id === tab));
  const active = TABS[activeIndex] ?? TABS[0]!;
  const ActiveIcon = active.Icon;
  const navStyle = { '--tab-index': activeIndex, '--tab-count': TABS.length } as CSSProperties;
  const show = (t: Tab) => !inSettings && tab === t;

  return (
    <div className={`app${minimized ? ' app--nav-minimized' : ''}`}>
      <main className="app-main">
        {/* V10.1.1 : chaque écran est isolé ; une erreur n'affiche qu'une fiche de récupération. */}
        <ErrorBoundary label={screen} resetKey={screen}>
        {show('workout') && <WorkoutActiveView settings={settings} />}
        {show('route') && (
          <Suspense fallback={<section className="view" aria-busy="true" aria-label="Chargement du Parcours" />}>
            <RouteView />
          </Suspense>
        )}
        {show('anatomy') && (
          <Suspense fallback={loading('Corps')}>
            <AnatomyView settings={settings} onOpenWorkout={() => selectTab('workout')} />
          </Suspense>
        )}
        {show('progression') && (
          <Suspense fallback={loading('Progression')}>
            <ProgressionView settings={settings} onStartWorkout={() => selectTab('workout')} focus={progressExercise} />
          </Suspense>
        )}
        {show('journal') && (
          <HistoryView onStartWorkout={() => selectTab('workout')} pastDraft={pastDraft} onPastDraftConsumed={clearPastDraft} />
        )}
        {inSettings && (
          <Suspense fallback={loading('Réglages')}>
            <SettingsView settings={settings} />
          </Suspense>
        )}
        </ErrorBoundary>
      </main>

      <ErrorBoundary label="minuteur" silent>
        <RestTimer vibration={settings.vibration} sound={settings.sound} />
      </ErrorBoundary>
      <ErrorBoundary label="mise à jour" silent>
        <UpdatePill />
      </ErrorBoundary>

      {/* Réglages : bouton discret en haut à gauche, hors de la pilule (V8). */}
      <button
        type="button"
        className={`settings-fab glass${inSettings ? ' settings-fab--open' : ''}`}
        aria-pressed={inSettings}
        aria-label={inSettings ? 'Fermer les réglages' : 'Réglages'}
        onClick={toggleSettings}
      >
        {inSettings ? <X size={20} aria-hidden="true" /> : <SettingsIcon size={20} aria-hidden="true" />}
      </button>

      <ErrorBoundary label="copilote" silent resetKey={screen}>
      <CopilotDock
        tucked={minimized}
        tab={screen}
        onEditPastSession={(draft) => {
          setPastDraft(draft);
          selectTab('journal');
        }}
        onOpenWorkout={() => selectTab('workout')}
      />
      </ErrorBoundary>

      <div className="scroll-edge" aria-hidden="true" />

      <nav className="tabbar-dock" aria-label="Navigation principale">
        <div className={`tabbar glass${inSettings ? ' tabbar--no-selection' : ''}`} style={navStyle} aria-hidden={minimized}>
          <span className="tabbar-indicator" aria-hidden="true" />
          {TABS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              className="tab"
              tabIndex={minimized ? -1 : 0}
              aria-current={show(id) ? 'page' : undefined}
              onClick={() => selectTab(id)}
            >
              <Icon size={22} strokeWidth={show(id) ? 2.4 : 1.9} aria-hidden="true" />
              <span className="tab-label">{label}</span>
              {id === 'workout' && hasActiveWorkout && <span className="tab-dot" aria-label="Séance en cours" />}
              {id === 'route' && runActive && <span className="tab-dot" aria-label="Course en cours" />}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="tabbar-mini glass"
          tabIndex={minimized ? 0 : -1}
          aria-hidden={!minimized}
          aria-label={`${active.label} : afficher la navigation`}
          onClick={() => setMinimized(false)}
        >
          <ActiveIcon size={22} strokeWidth={2.4} aria-hidden="true" />
          {active.id !== 'workout' && hasActiveWorkout && <span className="tab-dot tab-dot--mini" aria-hidden="true" />}
        </button>
      </nav>
    </div>
  );
}
