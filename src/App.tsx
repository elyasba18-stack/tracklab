import { lazy, Suspense, useCallback, useEffect, useState, type CSSProperties } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Activity, BookOpen, Dumbbell, Map as MapIcon, Settings as SettingsIcon, TrendingUp, X, type LucideIcon } from 'lucide-react';
import type { PastWorkoutDraft } from './types/workout';
import { DEFAULT_SETTINGS, syncSeedExercises, syncSeedTemplates, getActiveWorkout, getSettings } from './db/database';
import { RestTimer } from './components/RestTimer';
import { CopilotDock } from './components/CopilotDock';
import { UpdatePill } from './components/UpdatePill';
import { WorkoutActiveView } from './views/WorkoutActiveView';
import { HistoryView } from './views/HistoryView';
import { AnatomyView } from './views/AnatomyView';
import { ProgressionView } from './views/ProgressionView';
import { SettingsView } from './views/SettingsView';
import { useRun } from './runTracker';

// Parcours + Leaflet chargés à la demande (chunk séparé, précaché pour le hors-ligne).
const RouteView = lazy(() => import('./views/RouteView').then((m) => ({ default: m.RouteView })));

/** Onglets de la pilule (V8). Réglages vit à part, en haut à gauche. */
type Tab = 'workout' | 'route' | 'anatomy' | 'progression' | 'journal';
type Screen = Tab | 'settings';

const TABS: ReadonlyArray<{ id: Tab; label: string; Icon: LucideIcon }> = [
  { id: 'workout', label: 'Séance', Icon: Dumbbell },
  { id: 'route', label: 'Parcours', Icon: MapIcon },
  { id: 'anatomy', label: 'Anatomie', Icon: Activity },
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

  useEffect(() => {
    void syncSeedExercises().then(() => syncSeedTemplates());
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
        {show('workout') && <WorkoutActiveView settings={settings} />}
        {show('route') && (
          <Suspense fallback={<section className="view" aria-busy="true" aria-label="Chargement du Parcours" />}>
            <RouteView />
          </Suspense>
        )}
        {show('anatomy') && <AnatomyView />}
        {show('progression') && <ProgressionView settings={settings} onStartWorkout={() => selectTab('workout')} />}
        {show('journal') && (
          <HistoryView onStartWorkout={() => selectTab('workout')} pastDraft={pastDraft} onPastDraftConsumed={clearPastDraft} />
        )}
        {inSettings && <SettingsView settings={settings} />}
      </main>

      <RestTimer vibration={settings.vibration} sound={settings.sound} />
      <UpdatePill />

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

      <CopilotDock
        tucked={minimized}
        tab={screen}
        onEditPastSession={(draft) => {
          setPastDraft(draft);
          selectTab('journal');
        }}
        onOpenWorkout={() => selectTab('workout')}
      />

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
