import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initPwa } from './pwa';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

// Service Worker (Workbox, generateSW) : précache de l'app shell pour le mode hors ligne.
// Mode « prompt » : une mise à jour n'est appliquée qu'à la demande (Réglages).
initPwa();

// Demande au navigateur de ne pas purger IndexedDB en cas de manque d'espace.
void navigator.storage?.persist?.().catch(() => false);

const root = document.getElementById('root');
if (!root) throw new Error('Élément #root introuvable.');

createRoot(root).render(
  <StrictMode>
    {/* Dernier filet (V10.1.1) : même une erreur hors des écrans affiche la fiche de récupération. */}
    <ErrorBoundary label="application">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
