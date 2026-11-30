/**
 * Bilan complet en PDF (V10.3.2) — générateur PDF natif, sans dépendance, fonctions pures.
 *
 * Le document (A4, Helvetica, encodage WinAnsi, texte non compressé) est conçu pour être
 * relu par `universalImporter.ts` :
 *  - le résumé biométrique et les records sont placés AVANT toute date de séance (aucune
 *    date dans le titre ni le résumé), pour qu'aucun contexte de séance ne s'y applique ;
 *  - chaque séance commence par une ligne de contexte « Séance du JJ/MM/AAAA à HH:MM — Titre »
 *    (heure de la première série validée : clé anti-doublon de l'import), suivie d'un tableau
 *    à colonnes fixes, une cellule par instruction texte, bien séparées en X ;
 *  - la date de génération n'apparaît qu'à la toute fin du document.
 */
import type { PdfTextItem } from './universalImporter';

export interface ReportSetRow {
  exercise: string;
  setNumber: number;
  /** « 80 kg », « +10 kg », « Poids du corps » ou vide (chronométré). */
  load: string;
  reps: string;
  duration: string;
  distance: string;
  rpe: string;
  pr: boolean;
  /** Série d'échauffement (V11.5.1) : « Échauff. » à la place du numéro. */
  warmup?: boolean;
}

export interface ReportSession {
  /** Heure de la première série validée (ligne de contexte). */
  firstSetAt: number;
  title: string;
  /** « 52 min · RPE de séance 8 · 12 séries ». */
  summary: string;
  rows: ReportSetRow[];
}

export interface ReportMetricRow {
  date: string;
  weightKg: number;
  average: number;
  note: string;
}

export interface ReportRecordRow {
  exercise: string;
  record: string;
  kind: string;
}

export interface ReportInput {
  generatedAt: number;
  appVersion: string;
  /** Lignes du résumé biométrique (sans date). */
  bodySummary: string[];
  metrics: ReportMetricRow[];
  records: ReportRecordRow[];
  sessions: ReportSession[];
}

// ───────────────────────────── Mise en page ─────────────────────────────

const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 40;
const TOP = 800;
const BOTTOM = 56;
const ROW = 14;

/** Colonnes du tableau des séries (x de départ, largeur maximale du contenu). */
const SET_COLUMNS = [
  { title: 'Exercice', x: 40, max: 200 },
  { title: 'Série', x: 248, max: 30 },
  { title: 'Charge', x: 285, max: 72 },
  { title: 'Réps', x: 365, max: 30 },
  { title: 'Durée', x: 400, max: 40 },
  { title: 'Distance', x: 445, max: 44 },
  { title: 'Effort', x: 490, max: 30 },
  { title: 'Record', x: 524, max: 32 },
] as const;
const METRIC_COLUMNS = [
  { title: 'Date', x: 40, max: 80 },
  { title: 'Poids de corps (kg)', x: 130, max: 100 },
  { title: 'Moyenne 7 j', x: 250, max: 70 },
  { title: 'Note', x: 340, max: 210 },
] as const;
const RECORD_COLUMNS = [
  { title: 'Exercice', x: 40, max: 230 },
  { title: 'Record', x: 290, max: 120 },
  { title: 'Mesure', x: 430, max: 120 },
] as const;

// Chasses Helvetica (AFM, 1/1000 em) pour les caractères ASCII 32 à 126.
const WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** Largeur approchée d'un texte en points (accents : largeur de la lettre de base). */
export function textWidth(text: string, size: number, bold = false): number {
  let w = 0;
  for (const ch of text.normalize('NFD').replace(/\p{Diacritic}/gu, '')) {
    const code = ch.charCodeAt(0);
    w += code >= 32 && code <= 126 ? WIDTHS[code - 32]! : 600;
  }
  return (w / 1000) * size * (bold ? 1.06 : 1);
}

// ───────────────────────────── Encodage WinAnsi ─────────────────────────────

const CP1252: Record<string, number> = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e,
  '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
};

/** Texte → octets WinAnsi, échappés pour une chaîne PDF ; caractère hors table : « ? ». */
function pdfString(text: string): number[] {
  const out: number[] = [0x28];
  for (const ch of text.normalize('NFC')) {
    const code = ch.codePointAt(0)!;
    let byte = code >= 0x20 && code <= 0x7e ? code : code >= 0xa0 && code <= 0xff ? code : CP1252[ch];
    if (code === 0x202f || code === 0x00a0) byte = 0x20;
    if (byte === undefined) byte = 0x3f;
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) out.push(0x5c);
    out.push(byte);
  }
  out.push(0x29);
  return out;
}

const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

// ───────────────────────────── Construction ─────────────────────────────

interface TextOp {
  x: number;
  y: number;
  size: number;
  bold: boolean;
  text: string;
  gray?: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const formatReportDate = (t: number) => {
  const d = new Date(t);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} à ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Plus grande taille (≤ `size`, ≥ 6) pour que le texte tienne dans `max` points. */
const fit = (text: string, size: number, max: number, bold = false) => {
  let s = size;
  while (s > 6 && textWidth(text, s, bold) > max) s -= 0.5;
  return s;
};

/**
 * Construit le PDF. Renvoie les octets et les morceaux de texte écrits (mêmes positions que
 * dans le fichier), utiles pour vérifier la mise en page sans lecteur PDF.
 */
export function buildReportPdf(input: ReportInput): { bytes: Uint8Array; items: PdfTextItem[]; pages: number } {
  const pages: TextOp[][] = [[]];
  let y = TOP;
  const page = () => pages[pages.length - 1]!;
  const newPage = () => {
    pages.push([]);
    y = TOP;
  };
  const ensure = (space: number) => {
    if (y - space < BOTTOM) newPage();
  };
  const line = (text: string, size = 10, bold = false, gray = false, gap = ROW) => {
    ensure(gap);
    page().push({ x: MARGIN, y, size: fit(text, size, PAGE_W - 2 * MARGIN, bold), bold, text, gray });
    y -= gap;
  };
  type Column = { title: string; x: number; max: number };
  const tableRow = (columns: readonly Column[], cells: readonly string[], bold = false) => {
    columns.forEach((c, i) => {
      const text = cells[i] ?? '';
      if (text) page().push({ x: c.x, y, size: fit(text, 9, c.max, bold), bold, text });
    });
    y -= ROW;
  };
  /** Tableau ; l'en-tête est répété en haut de chaque nouvelle page. */
  const table = (columns: readonly Column[], rows: readonly string[][], onNewPage?: () => void) => {
    ensure(ROW * 2);
    tableRow(
      columns,
      columns.map((c) => c.title),
      true,
    );
    for (const r of rows) {
      if (y - ROW < BOTTOM) {
        newPage();
        onNewPage?.();
        tableRow(
          columns,
          columns.map((c) => c.title),
          true,
        );
      }
      tableRow(columns, r);
    }
    y -= 8;
  };

  line('Bilan complet TrackLab', 18, true, false, 26);
  line('Profil biométrique, records personnels et historique détaillé des séances.', 10, false, true, 24);

  line('Profil biométrique', 13, true, false, 18);
  for (const s of input.bodySummary) line(s, 10, false, false, ROW);
  y -= 4;
  if (input.metrics.length) {
    table(
      METRIC_COLUMNS,
      input.metrics.map((m) => [m.date, num(m.weightKg), num(m.average), m.note]),
    );
  }
  y -= 6;

  line('Records personnels', 13, true, false, 18);
  if (input.records.length) table(RECORD_COLUMNS, input.records.map((r) => [r.exercise, r.record, r.kind]));
  else line('Aucun record pour le moment.', 10, false, true);
  y -= 6;

  line('Historique des séances', 13, true, false, 20);
  if (input.sessions.length === 0) line('Aucune séance terminée.', 10, false, true);
  for (const session of input.sessions) {
    ensure(ROW * 4 + 10);
    const heading = `Séance du ${formatReportDate(session.firstSetAt)} — ${session.title}`;
    line(heading, 11, true, false, 15);
    if (session.summary) line(session.summary, 9, false, true, 15);
    table(
      SET_COLUMNS,
      session.rows.map((r) => [r.exercise, r.warmup ? 'Échauff.' : String(r.setNumber), r.load, r.reps, r.duration, r.distance, r.rpe, r.pr ? 'Record' : '']),
      // Suite sur une nouvelle page : la ligne de contexte est répétée (même date, même titre).
      () => line(heading, 11, true, false, 15),
    );
    y -= 4;
  }

  // Date de génération : uniquement à la fin (une date plus haut deviendrait un contexte).
  y -= 6;
  line(`Document généré par TrackLab ${input.appVersion} le ${formatReportDate(input.generatedAt)}. Réimportable : Réglages, Importer.`, 8, false, true);

  // Pied de page.
  pages.forEach((ops, i) => ops.push({ x: MARGIN, y: 28, size: 8, bold: false, text: `TrackLab · page ${i + 1} sur ${pages.length}`, gray: true }));

  return { ...serialize(pages), pages: pages.length };
}

const num = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

/** Assemble des morceaux d'octets sans étaler de grands tableaux (pas de débordement de pile). */
class ByteWriter {
  private chunks: Uint8Array[] = [];
  length = 0;
  push(part: string | Uint8Array): void {
    const bytes = typeof part === 'string' ? Uint8Array.from(ascii(part)) : part;
    this.chunks.push(bytes);
    this.length += bytes.length;
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const c of this.chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}


const NL = String.fromCharCode(10);

function serialize(pages: TextOp[][]): { bytes: Uint8Array; items: PdfTextItem[] } {
  const items: PdfTextItem[] = [];
  const objects: Uint8Array[] = [new Uint8Array(), new Uint8Array()]; // 1 : catalogue, 2 : pages (remplis plus bas)
  const add = (body: Uint8Array | string) => {
    objects.push(typeof body === 'string' ? Uint8Array.from(ascii(body)) : body);
    return objects.length;
  };
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'); // 3
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'); // 4
  const pageIds: number[] = [];
  pages.forEach((ops, index) => {
    const content = new ByteWriter();
    for (const op of ops) {
      content.push(`BT ${op.gray ? '0.45 g' : '0 g'} /${op.bold ? 'F2' : 'F1'} ${op.size} Tf ${op.x} ${op.y} Td `);
      content.push(Uint8Array.from(pdfString(op.text)));
      content.push(' Tj ET' + NL);
      items.push({ str: op.text, x: op.x, y: op.y, width: textWidth(op.text, op.size, op.bold), height: op.size, page: index + 1 });
    }
    const stream = new ByteWriter();
    stream.push(`<< /Length ${content.length} >>${NL}stream${NL}`);
    stream.push(content.bytes());
    stream.push(`${NL}endstream`);
    const contentId = add(stream.bytes());
    pageIds.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`));
  });
  objects[0] = Uint8Array.from(ascii('<< /Type /Catalog /Pages 2 0 R >>'));
  objects[1] = Uint8Array.from(ascii(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`));

  const out = new ByteWriter();
  out.push(`%PDF-1.4${NL}`);
  out.push(Uint8Array.from([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // marque binaire
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out.push(`${i + 1} 0 obj${NL}`);
    out.push(body);
    out.push(`${NL}endobj${NL}`);
  });
  const xref = out.length;
  out.push(`xref${NL}0 ${objects.length + 1}${NL}0000000000 65535 f ${NL}`);
  for (const o of offsets) out.push(`${String(o).padStart(10, '0')} 00000 n ${NL}`);
  out.push(`trailer${NL}<< /Size ${objects.length + 1} /Root 1 0 R /Info << /Producer (TrackLab) /Title (Bilan complet TrackLab) >> >>${NL}startxref${NL}${xref}${NL}%%EOF${NL}`);
  return { bytes: out.bytes(), items };
}
