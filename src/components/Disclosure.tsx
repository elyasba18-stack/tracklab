import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

/**
 * Pilule accordéon Liquid Glass (V10.2) : en-tête tactile de 56 px (titre, résumé, chevron
 * qui pivote de 90° à l'ouverture), contenu replié par défaut pour réduire le scroll.
 * Le contenu n'est monté qu'à la première ouverture, puis gardé pour une fermeture fluide.
 */
export function Disclosure({
  title,
  meta,
  defaultOpen = false,
  forceOpen = false,
  flush = false,
  level = 2,
  className,
  children,
}: {
  title: ReactNode;
  /** Résumé à droite du titre (nombre d'exercices, dernière pesée…). */
  meta?: ReactNode;
  defaultOpen?: boolean;
  /** Ouvert d'office (recherche en cours, par ex.), sans toucher à l'état choisi. */
  forceOpen?: boolean;
  /** Contenu collé aux bords (une liste à filets), sans marge intérieure. */
  flush?: boolean;
  /** Niveau du titre (2 : section d'écran, 3 : sous-section). */
  level?: 2 | 3;
  className?: string;
  children: ReactNode;
}) {
  const [userOpen, setUserOpen] = useState(defaultOpen);
  const [mounted, setMounted] = useState(defaultOpen || forceOpen);
  const open = forceOpen || userOpen;
  if (open && !mounted) setMounted(true);
  const bodyId = useId();
  const Heading = level === 3 ? 'h3' : 'h2';

  return (
    <section className={`disclosure${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`}>
      <Heading className="disclosure-heading">
        <button
          type="button"
          className="disclosure-head"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setUserOpen(!open)}
        >
          <span className="disclosure-title">{title}</span>
          {meta !== undefined && meta !== null && <span className="disclosure-meta num">{meta}</span>}
          <ChevronRight size={20} className="disclosure-chevron" aria-hidden="true" />
        </button>
      </Heading>
      <div id={bodyId} className="disclosure-body" aria-hidden={!open}>
        <div className="disclosure-inner">{mounted && <div className={`disclosure-content${flush ? ' disclosure-content--flush' : ''}`}>{children}</div>}</div>
      </div>
    </section>
  );
}
