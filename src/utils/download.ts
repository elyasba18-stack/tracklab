/**
 * Téléchargement d'un fichier généré (V10.3.2), fiable sur Android Chrome et en PWA installée.
 *
 * - CSV : BOM UTF-8 garanti en tête (un seul), type `text/csv;charset=utf-8;`.
 * - Le lien `<a download>` est attaché à `document.body` avant le clic, puis retiré, et l'URL
 *   du Blob n'est révoquée qu'après 15 s : le gestionnaire de téléchargements d'Android lit
 *   le fichier après le clic, une révocation précoce donne un fichier de 0 octet.
 * - Sur Android, les CSV et PDF partent en URL `data:` (contenu inclus dans le lien) : le
 *   téléchargement ne dépend plus d'un Blob que le gestionnaire doit relire ailleurs. La
 *   sauvegarde JSON garde le chemin Blob, qui fonctionne déjà.
 */
export const REVOKE_DELAY_MS = 15_000;
export const CSV_MIME = 'text/csv;charset=utf-8;';
const BOM = '\uFEFF';
/** Au-delà, l'URL `data:` devient lourde : retour au Blob. */
const DATA_URL_MAX_BYTES = 5 * 1024 * 1024;

export const isAndroid = (ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent) => /Android/i.test(ua);

/** Contenu final du fichier : BOM ajouté aux CSV qui n'en ont pas, jamais doublé. */
export function fileBody(content: string | Uint8Array, mimeType: string): string | Uint8Array {
  if (typeof content !== 'string' || !mimeType.startsWith('text/csv')) return content;
  return BOM + content.replace(/^\uFEFF/, '');
}

/** Octets → base64, par tranches (pas de débordement de pile sur un gros fichier). */
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function toDataUrl(content: string | Uint8Array, mimeType: string): string {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  return `data:${mimeType.replace(/;+$/, '').replace(/\s/g, '')};base64,${toBase64(bytes)}`;
}

export function downloadFile(fileName: string, content: string | Uint8Array, mimeType: string): void {
  const body = fileBody(content, mimeType);
  const blob = new Blob([body as BlobPart], { type: mimeType });
  const viaDataUrl = isAndroid() && !mimeType.includes('json') && blob.size <= DATA_URL_MAX_BYTES;
  const url = viaDataUrl ? toDataUrl(body, mimeType) : URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
    if (!viaDataUrl) URL.revokeObjectURL(url);
  }, REVOKE_DELAY_MS);
}
