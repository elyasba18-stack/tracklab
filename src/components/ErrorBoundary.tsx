import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Flag, RefreshCw, RotateCcw } from 'lucide-react';
import { recoverActiveWorkout } from '../db/database';
import { checkForUpdate } from '../pwa';

/**
 * Filet de sécurité (V10.1.1) : une erreur de rendu dans un écran ne démonte plus toute
 * l'application (écran noir). L'écran fautif est remplacé par une fiche de récupération ;
 * la barre d'onglets, les Réglages et la mise à jour restent accessibles.
 */

interface BoundaryProps {
  /** Nom de la zone protégée (journal d'erreur, texte affiché). */
  label: string;
  children: ReactNode;
  /** Change de valeur → nouvel essai automatique (changement d'onglet, par ex.). */
  resetKey?: unknown;
  /** Zone discrète (copilote, minuteur) : rien n'est affiché en cas d'erreur. */
  silent?: boolean;
}

interface BoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[TrackLab] Erreur dans « ${this.props.label} »`, error, info.componentStack);
  }

  override componentDidUpdate(previous: BoundaryProps): void {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  private retry = () => this.setState({ error: null });

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    if (this.props.silent) return null;
    return <RecoveryScreen label={this.props.label} message={this.state.error.message} onRetry={this.retry} />;
  }
}

function RecoveryScreen({ label, message, onRetry }: { label: string; message: string; onRetry: () => void }) {
  const [status, setStatus] = useState<string | null>(null);
  return (
    <section className="view recovery" role="alert">
      <div className="panel panel-pad recovery-card">
        <AlertTriangle size={28} className="recovery-icon" aria-hidden="true" />
        <h1 className="recovery-title">Cet écran a rencontré un problème</h1>
        <p className="muted">
          Vos données sont intactes. Réessayez ; si le problème persiste, terminez la séance en cours ou recherchez une mise à jour.
        </p>
        <div className="recovery-actions">
          <button type="button" className="btn btn-primary btn-block" onClick={onRetry}>
            <RotateCcw size={18} aria-hidden="true" />
            Réessayer
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-block"
            onClick={() =>
              void recoverActiveWorkout().then((r) => {
                setStatus(r === 'none' ? 'Aucune séance en cours.' : r === 'saved' ? 'Séance terminée et enregistrée dans le Carnet.' : 'Séance vide abandonnée.');
                onRetry();
              })
            }
          >
            <Flag size={18} aria-hidden="true" />
            Terminer la séance en cours
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-block"
            onClick={() => {
              setStatus('Recherche d’une mise à jour…');
              void checkForUpdate().then((r) =>
                setStatus(r === 'found' ? 'Mise à jour trouvée : actualisation…' : r === 'up-to-date' ? 'Application déjà à jour.' : 'Recherche impossible pour le moment.'),
              );
            }}
          >
            <RefreshCw size={18} aria-hidden="true" />
            Rechercher une mise à jour
          </button>
          <button type="button" className="btn btn-ghost btn-block" onClick={() => window.location.reload()}>
            Recharger l’application
          </button>
        </div>
        {status && (
          <p className="section-note" role="status">
            {status}
          </p>
        )}
        <details className="recovery-details">
          <summary>Détails techniques</summary>
          <p className="num">
            {label} : {message}
          </p>
        </details>
      </div>
    </section>
  );
}
