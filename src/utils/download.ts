/**
 * Téléchargement d'un fichier généré (V10.3.1), fiable sur Android Chrome et en PWA installée.
 *
 * Le gestionnaire de téléchargements d'Android lit le Blob de façon asynchrone, après le clic :
 * révoquer l'URL trop tôt donne un fichier tronqué ou vide. L'URL reste donc valide 15 s, et
 * le lien reste dans le document jusqu'à sa révocation.
 */
export const REVOKE_DELAY_MS = 15_000;

export function downloadTextFile(fileName: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
    link.remove();
  }, REVOKE_DELAY_MS);
}
