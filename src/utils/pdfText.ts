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

/** Le strict nécessaire de l'API pdf.js (navigateur ou build « legacy » sous Node, pour les tests). */
export interface PdfJsLike {
  getDocument(params: {
    data: Uint8Array;
    disableFontFace?: boolean;
    useSystemFonts?: boolean;
    useWorkerFetch?: boolean;
    useWasm?: boolean;
    stopAtErrors?: boolean;
    verbosity?: number;
  }): {
    promise: Promise<{
      numPages: number;
      getPage(n: number): Promise<{ getTextContent(): Promise<{ items: unknown[] }> }>;
    }>;
    destroy(): Promise<void>;
  };
}

/** Lit le texte positionné de chaque page avec l'instance pdf.js fournie. */
export async function readPdfTextItems(pdfjs: PdfJsLike, data: ArrayBuffer | Uint8Array): Promise<PdfTextItem[]> {
  const task = pdfjs.getDocument({
    data: data instanceof Uint8Array ? data : new Uint8Array(data),
    disableFontFace: true,
    useSystemFonts: false,
    useWorkerFetch: false,
    useWasm: false,
    stopAtErrors: false,
    verbosity: 0,
  });
  const doc = await task.promise;
  try {
    const items: PdfTextItem[] = [];
    for (let page = 1; page <= Math.min(doc.numPages, MAX_PAGES); page++) {
      const content = await (await doc.getPage(page)).getTextContent();
      for (const raw of content.items) {
        const item = raw as { str?: string; transform?: number[]; width?: number; height?: number };
        if (!item.str || !item.transform) continue;
        const [, , , scaleY = 10, x = 0, y = 0] = item.transform;
        items.push({ str: item.str, x, y, width: item.width ?? 0, height: item.height || Math.abs(scaleY), page });
      }
    }
    return items;
  } finally {
    void task.destroy();
  }
}

export async function extractPdfTextItems(data: ArrayBuffer): Promise<PdfTextItem[]> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return readPdfTextItems(pdfjs as unknown as PdfJsLike, data);
}
