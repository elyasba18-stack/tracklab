/**
 * Import CSV (V10.1.2) — fonctions pures, testées : lecture d'un CSV (séparateur `;` ou
 * `,`, guillemets, retours à la ligne dans une cellule, BOM), détection du type (séances ou
 * biométrie) et conversion des lignes. Compatible avec les exports CSV de TrackLab
 * (`buildSetsCsv`, `buildBodyweightCsv`) et tolérant aux en-têtes proches d'autres outils.
 */
import type { CardioMetrics } from '../types/workout';
import { cleanCardio } from './cardio';

export type CsvKind = 'sets' | 'bodyweight';

/** Découpe un texte CSV en lignes de cellules. Le séparateur est déduit de l'en-tête. */
export function parseCsv(text: string): { rows: string[][]; separator: ';' | ',' } {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const count = (ch: string) => {
    let n = 0;
    let quoted = false;
    for (const c of firstLine) {
      if (c === '"') quoted = !quoted;
      else if (c === ch && !quoted) n++;
    }
    return n;
  };
  const separator: ';' | ',' = count(';') >= count(',') && count(';') > 0 ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i]!;
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === separator) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && clean[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return { rows: rows.map((r) => r.map(unneutralize)), separator };
}

/** Annule la neutralisation d'injection de formule de l'export (« '=… » → « =… »). */
const unneutralize = (cell: string) => (/^'[=+\-@\t\r]/.test(cell) ? cell.slice(1) : cell).trim();

const key = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Index de la première colonne dont l'en-tête correspond à un alias. */
function column(header: readonly string[], aliases: readonly string[]): number {
  const keys = header.map(key);
  for (const alias of aliases) {
    const i = keys.indexOf(alias);
    if (i >= 0) return i;
  }
  return -1;
}

const COLUMNS = {
  date: ['date', 'jour', 'day'],
  title: ['seance', 'session', 'workout', 'entrainement'],
  exercise: ['exercice', 'exercise', 'mouvement'],
  category: ['categorie', 'category'],
  muscle: ['muscle principal', 'muscle', 'primary muscle'],
  weight: ['poids', 'weight', 'charge', 'kg'],
  added: ['lest', 'added weight'],
  reps: ['repetitions', 'reps', 'rep'],
  duration: ['duree', 'duration', 'temps'],
  distance: ['distance'],
  rpe: ['rpe', 'effort'],
  warmup: ['echauffement', 'echauff', 'warmup', 'warm up'],
  note: ['note', 'notes', 'commentaire'],
} as const;

export function detectCsvKind(header: readonly string[]): CsvKind | null {
  if (column(header, COLUMNS.exercise) >= 0 && (column(header, COLUMNS.reps) >= 0 || column(header, COLUMNS.duration) >= 0)) return 'sets';
  if (column(header, COLUMNS.date) >= 0 && column(header, COLUMNS.weight) >= 0 && column(header, COLUMNS.exercise) < 0) return 'bodyweight';
  return null;
}

/** Nombre CSV : « 62,5 », « 62.5 », « 1 234,5 » ; `null` si vide ou illisible. */
export function parseCsvNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  let t = raw.replace(/[\s  ]/g, '');
  if (!t) return null;
  if (t.includes(',') && t.includes('.')) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Date CSV en heure locale : « 2026-11-20 18:30 », « 2026-11-20 », « 20/11/2026 18:30 ». */
export function parseCsvDate(raw: string | undefined): number | null {
  if (!raw) return null;
  const t = raw.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(t);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 12), Number(m[5] ?? 0), Number(m[6] ?? 0)).getTime();
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2}))?/.exec(t);
  if (m) return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4] ?? 12), Number(m[5] ?? 0)).getTime();
  return null;
}

export interface CsvSetRow {
  at: number;
  exercise: string;
  category: string;
  muscle: string;
  weightKg: number | null;
  addedWeightKg: number | null;
  reps: number | null;
  durationSec: number | null;
  distanceMeters: number | null;
  rpe: number | null;
  /** Série d'échauffement (V11.5.1), présente seulement si vraie. */
  isWarmup?: boolean;
  /** Réglages et mesures de cardio (V12.2), présents seulement s'ils sont renseignés. */
  cardio?: CardioMetrics;
}

/** Colonnes de cardio (V12.2) reconnues par leur en-tête (export CSV de TrackLab ou autre appli). */
export const CARDIO_HEADERS: Readonly<Record<keyof CardioMetrics, RegExp>> = {
  inclinePct: /^(inclinaison|incline|pente)$/,
  level: /^(niveau|level|resistance)$/,
  calories: /^(calories|kcal|calories kcal)$/,
  avgHeartRate: /^(fc moyenne|fc|frequence cardiaque|frequence cardiaque moyenne|heart rate|avg heart rate|bpm)$/,
};

/** Index des colonnes de cardio d'un en-tête (clé normalisée : minuscules, sans accents ni parenthèses). */
export function cardioColumns(header: readonly string[]): Partial<Record<keyof CardioMetrics, number>> {
  const keys = header.map(key);
  const out: Partial<Record<keyof CardioMetrics, number>> = {};
  for (const [field, re] of Object.entries(CARDIO_HEADERS) as [keyof CardioMetrics, RegExp][]) {
    const i = keys.findIndex((k) => re.test(k));
    if (i >= 0) out[field] = i;
  }
  return out;
}

/** Mesures de cardio d'une ligne (bornées par `cleanCardio`). */
export function readCardio(row: readonly string[], cols: Partial<Record<keyof CardioMetrics, number>>): CardioMetrics | undefined {
  const raw: Record<string, number | null> = {};
  for (const [field, i] of Object.entries(cols)) raw[field] = parseCsvNumber(row[i]?.trim());
  return cleanCardio(raw);
}

export interface CsvSession {
  title: string;
  startedAt: number;
  endedAt: number;
  rows: CsvSetRow[];
}

/** Séries d'un CSV de séances, regroupées par séance (même titre, même jour, à moins de 4 h d'écart). */
export function parseSetsCsv(text: string): { sessions: CsvSession[]; skippedRows: number } {
  const { rows } = parseCsv(text);
  const [header, ...data] = rows;
  if (!header || detectCsvKind(header) !== 'sets') return { sessions: [], skippedRows: rows.length };
  const col = Object.fromEntries(Object.entries(COLUMNS).map(([k, aliases]) => [k, column(header, aliases)])) as Record<keyof typeof COLUMNS, number>;
  const get = (r: string[], k: keyof typeof COLUMNS) => (col[k] >= 0 ? (r[col[k]] ?? '').trim() : '');
  const cardioCols = cardioColumns(header);

  let skippedRows = 0;
  const parsed: Array<CsvSetRow & { title: string }> = [];
  for (const r of data) {
    const at = parseCsvDate(get(r, 'date'));
    const exercise = get(r, 'exercise');
    if (at === null || !exercise) {
      skippedRows++;
      continue;
    }
    parsed.push({
      at,
      title: get(r, 'title') || 'Séance importée',
      exercise,
      category: get(r, 'category'),
      muscle: get(r, 'muscle'),
      weightKg: parseCsvNumber(get(r, 'weight')),
      addedWeightKg: parseCsvNumber(get(r, 'added')),
      reps: parseCsvNumber(get(r, 'reps')),
      durationSec: parseCsvNumber(get(r, 'duration')),
      distanceMeters: parseCsvNumber(get(r, 'distance')),
      rpe: parseCsvNumber(get(r, 'rpe')),
      ...(isWarmupCell(get(r, 'warmup')) ? { isWarmup: true } : {}),
      ...(readCardio(r, cardioCols) ? { cardio: readCardio(r, cardioCols)! } : {}),
    });
  }
  parsed.sort((a, b) => a.at - b.at);

  const sessions: CsvSession[] = [];
  const day = (t: number) => new Date(t).toDateString();
  for (const { title, ...row } of parsed) {
    const last = sessions[sessions.length - 1];
    if (last && last.title === title && day(last.startedAt) === day(row.at) && row.at - last.endedAt <= 4 * 3_600_000) {
      last.rows.push(row);
      last.endedAt = Math.max(last.endedAt, row.at);
    } else sessions.push({ title, startedAt: row.at, endedAt: row.at, rows: [row] });
  }
  return { sessions, skippedRows };
}

export interface CsvBodyMetric {
  date: string;
  weightKg: number;
  note: string;
}

/** Pesées d'un CSV de biométrie (date + poids, note facultative). */
export function parseBodyweightCsv(text: string): { metrics: CsvBodyMetric[]; skippedRows: number } {
  const { rows } = parseCsv(text);
  const [header, ...data] = rows;
  if (!header || detectCsvKind(header) !== 'bodyweight') return { metrics: [], skippedRows: rows.length };
  const iDate = column(header, COLUMNS.date);
  const iWeight = column(header, COLUMNS.weight);
  const iNote = column(header, COLUMNS.note);
  const pad = (n: number) => String(n).padStart(2, '0');
  const metrics: CsvBodyMetric[] = [];
  let skippedRows = 0;
  for (const r of data) {
    const at = parseCsvDate(r[iDate]);
    const weightKg = parseCsvNumber(r[iWeight]);
    if (at === null || weightKg === null || weightKg <= 0) {
      skippedRows++;
      continue;
    }
    const d = new Date(at);
    metrics.push({ date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, weightKg, note: iNote >= 0 ? (r[iNote] ?? '').trim() : '' });
  }
  return { metrics, skippedRows };
}

export interface ImportSummaryInput {
  workouts: number;
  sets: number;
  metrics: number;
  exercisesCreated: number;
  duplicates: number;
  unknownFiles: readonly string[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

/** Résumé affiché après un import CSV : « 3 séances (24 séries), 12 pesées, 2 exercices importés ». */
export function formatImportSummary(r: ImportSummaryInput): string {
  const parts = [
    `${plural(r.workouts, 'séance')}${r.sets ? ` (${plural(r.sets, 'série')})` : ''}`,
    plural(r.metrics, 'pesée'),
    plural(r.exercisesCreated, 'exercice'),
  ];
  let text = `Import CSV : ${parts.join(', ')} importés.`;
  if (r.duplicates) text += ` ${plural(r.duplicates, 'élément déjà présent', 'éléments déjà présents')}, ignoré${r.duplicates > 1 ? 's' : ''}.`;
  if (r.unknownFiles.length) text += ` Format non reconnu : ${r.unknownFiles.join(', ')}.`;
  return text;
}

/** Cellule « échauffement » vraie : oui, x, 1, vrai, W, échauffement… (V11.5.1). */
export function isWarmupCell(raw: string | undefined): boolean {
  const t = key(raw ?? '');
  return /^(oui|o|x|1|vrai|true|yes|y|w|echauff|echauffement|warm ?up)$/.test(t);
}
