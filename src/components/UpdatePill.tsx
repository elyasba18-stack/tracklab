import { useState } from 'react';
import { X } from 'lucide-react';
import { applyPwaUpdate, usePwaState } from '../pwa';

/**
 * Pilule Liquid Glass « Nouvelle version disponible » (V8.2), en haut de l'écran dès
 * qu'un nouveau déploiement est prêt en arrière-plan. Rien ne bascule sans un toucher
 * sur « Actualiser » (jamais en pleine série) ; IndexedDB n'est jamais touché.
 */
export function UpdatePill() {
  const pwa = usePwaState();
  const [hidden, setHidden] = useState(false);
  const [applying, setApplying] = useState(false);
  if (pwa !== 'update-available' || hidden) return null;

  return (
    <div className="update-pill glass" role="status" aria-live="polite">
      <span className="update-pill-text">Nouvelle version disponible</span>
      <div className="update-pill-actions">
        <button
          type="button"
          className="btn btn-primary btn-compact update-pill-btn"
          disabled={applying}
          onClick={() => {
            setApplying(true);
            void applyPwaUpdate().catch(() => setApplying(false));
          }}
        >
          {applying ? 'Actualisation…' : 'Actualiser'}
        </button>
        <button type="button" className="icon-btn icon-btn--plain" onClick={() => setHidden(true)} aria-label="Plus tard (la mise à jour reste dans Réglages)">
          <X size={18} />
        </button>
      </div>
    </div>
  );
}
