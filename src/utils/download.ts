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

// ───────────────────────────── Partage natif (V11.3) ─────────────────────────────

/** Préférence de l'appareil : partager les exports (Drive, WhatsApp, e-mail…) plutôt que les télécharger. */
const SHARE_PREF_KEY = 'tracklab.exportShare';

/** Le navigateur sait-il partager un fichier (Web Share API niveau 2) ? */
export function canShareFiles(): boolean {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function' || typeof File === 'undefined') return false;
    return navigator.canShare({ files: [new File(['TrackLab'], 'tracklab.txt', { type: 'text/plain' })] });
  } catch {
    return false;
  }
}

/** Préférence enregistrée, sinon : partage par défaut sur Android quand il est disponible. */
export function readSharePreference(): boolean {
  try {
    const raw = localStorage.getItem(SHARE_PREF_KEY);
    if (raw === 'true' || raw === 'false') return raw === 'true';
  } catch {
    /* stockage indisponible */
  }
  return isAndroid() && canShareFiles();
}

export function writeSharePreference(share: boolean): void {
  try {
    localStorage.setItem(SHARE_PREF_KEY, String(share));
  } catch {
    /* stockage indisponible : préférence non gardée */
  }
}

export type DeliveryResult = 'shared' | 'downloaded' | 'cancelled';

/**
 * Exporte un fichier : feuille de partage du système si demandé et possible
 * (`navigator.share({ files })`), sinon téléchargement classique. Un type que le partage
 * refuse (JSON sur certains Android) est réessayé en `text/plain`, le nom du fichier gardant
 * son extension. Annulation par l'utilisateur : rien n'est téléchargé. Toute autre erreur
 * (activation expirée, partage indisponible) : repli automatique sur le téléchargement.
 */
export async function shareOrDownload(fileName: string, content: string | Uint8Array, mimeType: string, preferShare: boolean): Promise<DeliveryResult> {
  if (preferShare && canShareFiles()) {
    const body = fileBody(content, mimeType) as BlobPart;
    const types = [mimeType.replace(/;+$/, ''), ...(typeof content === 'string' ? ['text/plain'] : [])];
    for (const type of types) {
      const file = new File([body], fileName, { type });
      if (!navigator.canShare({ files: [file] })) continue;
      try {
        await navigator.share({ files: [file], title: fileName });
        return 'shared';
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
        break; // autre erreur : téléchargement classique
      }
    }
  }
  downloadFile(fileName, content, mimeType);
  return 'downloaded';
}
