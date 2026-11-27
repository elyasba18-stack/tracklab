import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Dumbbell, History, PersonStanding, Settings as SettingsIcon, TrendingUp, type LucideIcon } from 'lucide-react';
import { DEFAULT_SETTINGS, syncSeedExercises, syncSeedTemplates, getActiveWorkout, getSettings } from './db/database';
import { RestTimer } from './components/RestTimer';
import { WorkoutActiveView } from './views/WorkoutActiveView';
import { HistoryView } from './views/HistoryView';
import { AnatomyView } from './views/AnatomyView';
import { ProgressionView } from './views/ProgressionView';
import { SettingsView } from './views/SettingsView';

type Tab = 'workout' | 'anatomy' | 'progression' | 'history' | 'settings';

const TABS: ReadonlyArray<{ id: Tab; label: string; Icon: LucideIcon }> = [
  { id: 'workout', label: 'Séance', Icon: Dumbbell },
  { id: 'anatomy', label: 'Anatomie', Icon: PersonStanding },
  { id: 'progression', label: 'Progression', Icon: TrendingUp },
  { id: 'history', label: 'Historique', Icon: History },
  { id: 'settings', label: 'Réglages', Icon: SettingsIcon },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('workout');
  const settings = useLiveQuery(getSettings, []) ?? DEFAULT_SETTINGS;
  const hasActiveWorkout = useLiveQuery(async () => Boolean(await getActiveWorkout()), []) ?? false;

  useEffect(() => {
    void syncSeedExercises().then(() => syncSeedTemplates());
  }, []);

  const selectTab = (next: Tab) => {
    setTab(next);
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="app">
      <main className="app-main">
        {tab === 'workout' && <WorkoutActiveView settings={settings} />}
        {tab === 'anatomy' && <AnatomyView />}
        {tab === 'progression' && <ProgressionView settings={settings} />}
        {tab === 'history' && <HistoryView />}
        {tab === 'settings' && <SettingsView settings={settings} />}
      </main>

      <RestTimer vibration={settings.vibration} sound={settings.sound} />

      <nav className="tabbar" aria-label="Navigation principale">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            className="tab"
            aria-current={tab === id ? 'page' : undefined}
            onClick={() => selectTab(id)}
          >
            <Icon size={24} strokeWidth={tab === id ? 2.4 : 2} aria-hidden="true" />
            <span>{label}</span>
            {id === 'workout' && hasActiveWorkout && <span className="tab-dot" aria-label="Séance en cours" />}
          </button>
        ))}
      </nav>
    </div>
  );
}
