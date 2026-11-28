/**
 * Extraction du texte positionné d'un PDF (V10.3), entièrement dans le navigateur.
 *
 * `pdfjs-dist` n'est chargé qu'à l'import d'un PDF (module séparé, hors du bundle principal).
 * Son worker est un fichier de l'application (`?url` : chemin relatif, compatible GitHub
 * Pages), précaché par le Service Worker : l'extraction fonctionne hors ligne. Aucun appel
 * réseau : le document est lu depuis la mémoire, sans polices ni tables CMap distantes, et
 * pas de module WebAssembly.
 */
import type { PdfTextItem } from './universalImporter';

/** Pages lues au plus (un bilan dépasse rarement quelques pages). */
const MAX_PAGES = 50;

export async function extractPdfTextItems(data: ArrayBuffer): Promise<PdfTextItem[]> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    useWasm: false,
    stopAtErrors: false,
  });
  const doc = await task.promise;
  try {
    const items: PdfTextItem[] = [];
    for (let page = 1; page <= Math.min(doc.numPages, MAX_PAGES); page++) {
      const content = await (await doc.getPage(page)).getTextContent();
      for (const item of content.items) {
        if (!('str' in item) || !item.str) continue;
        const [, , , scaleY = 10, x = 0, y = 0] = item.transform as number[];
        items.push({ str: item.str, x, y, width: item.width, height: item.height || Math.abs(scaleY), page });
      }
    }
    return items;
  } finally {
    void task.destroy();
  }
}
