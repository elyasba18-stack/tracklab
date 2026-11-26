import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './index.css';

// Service Worker (Workbox, generateSW) : précache de l'app shell pour le mode hors ligne.
// Mise à jour automatique au prochain lancement.
registerSW({ immediate: true });

// Demande au navigateur de ne pas purger IndexedDB en cas de manque d'espace.
void navigator.storage?.persist?.().catch(() => false);

const root = document.getElementById('root');
if (!root) throw new Error('Élément #root introuvable.');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
