/**
 * Parseur universel (V10.3) — fonctions pures, testées, sans accès à la base ni au réseau.
 *
 * Aucun nom de clé ni ordre de colonnes n'est figé : chaque fichier (CSV, JSON, texte PDF)
 * est d'abord découpé en tableaux, puis chaque colonne est notée vers un champ interne à
 * partir de son en-tête (casse et accents ignorés) ET du contenu de ses 5 premières lignes
 * (dates, nombres, unités, noms d'exercices connus…). La meilleure combinaison colonne →
 * champ est retenue, puis chaque tableau est classé : séances, mesures biométriques,
 * exercices, ou plusieurs à la fois. Le résultat (`ImportPlan`) est importé par
 * `importCsvSessions`, `importCsvBodyMetrics` et `importCsvExercises` (sans doublon).
 */
import { cardioColumns, isWarmupCell, readCardio, type CsvBodyMetric, type CsvSession, type CsvSetRow } from './csvImport';

export type FieldId =
  | 'date'
  | 'sessionName'
  | 'exerciseName'
  | 'setNumber'
  | 'weight'
  | 'reps'
  | 'rpe'
  | 'bodyWeight'
  | 'bodyFat'
  | 'notes'
  | 'addedWeight'
  | 'duration'
  | 'distance'
  | 'category'
  | 'muscle';

export type DataKind = 'workouts' | 'bodyMetrics' | 'exercises' | 'profile';
export type SourceFormat = 'json' | 'csv' | 'pdf';

/** Tableau brut, quelle que soit sa source. `header` vaut `null` si aucune ligne d'en-tête n'a été reconnue. */
export interface RawTable {
  name: string;
  header: string[] | null;
  rows: string[][];
}

export interface ExerciseDraft {
  name: string;
  category: string;
  muscle: string;
}

export interface SectionReport {
  name: string;
  kinds: DataKind[];
  /** Champ interne → en-tête (ou « colonne N ») retenu. */
  mapping: Partial<Record<FieldId, string>>;
  rows: number;
}

export interface ImportPlan {
  sessions: CsvSession[];
  metrics: CsvBodyMetric[];
  exercises: ExerciseDraft[];
  sections: SectionReport[];
  skippedRows: number;
  /** Taille trouvée (V11 : colonne « Taille », ligne « Taille : 178 cm » d'un bilan PDF), `null` sinon. */
  heightCm: number | null;
  /** Profil trouvé (V11.1) : taille, sexe, âge, mensurations ; seuls les champs lus sont présents. */
  profile: ImportedProfile;
}

export interface ImportedProfile {
  heightCm?: number;
  sex?: 'male' | 'female';
  ageYears?: number;
  waistCm?: number;
  neckCm?: number;
  hipCm?: number;
}

export interface AnalyzeOptions {
  /** Noms d'exercices déjà connus (bibliothèque) : renforcent la détection de la colonne « exercice ». */
  knownExercises?: readonly string[];
}

// ───────────────────────────── Normalisation ─────────────────────────────

/** Minuscules, sans accents ni ponctuation : « Poids (kg) » → « poids kg ». */
export const normalizeText = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9%#]+/g, ' ')
    .trim();

const stripBom = (s: string) => s.replace(/^\uFEFF/, '');

/**
 * Nombre « souple » : « 70,5 kg », « 62.5 », « 1 234,5 », « 1,234.5 », « 18 % » → nombre ;
 * `null` si la cellule ne commence pas par un nombre.
 */
export function parseLooseNumber(raw: string | undefined | null): number | null {
  if (raw === undefined || raw === null) return null;
  const m = /^[^\d+-]{0,3}([-+]?\d[\d\s  '.,]*)/.exec(String(raw).trim());
  if (!m) return null;
  let t = m[1]!.replace(/[\s  ']/g, '').replace(/[.,]$/, '');
  const lastComma = t.lastIndexOf(',');
  const lastDot = t.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // Le dernier séparateur est la décimale, l'autre le séparateur de milliers.
    t = lastComma > lastDot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  } else if (lastComma >= 0) {
    t = /^\d{1,3}(,\d{3})+$/.test(t) && t.split(',').length > 2 ? t.replace(/,/g, '') : t.replace(',', '.');
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const MONTHS: Record<string, number> = {
  janvier: 1, janv: 1, jan: 1, january: 1,
  fevrier: 2, fevr: 2, fev: 2, feb: 2, february: 2,
  mars: 3, mar: 3, march: 3,
  avril: 4, avr: 4, apr: 4, april: 4,
  mai: 5, may: 5,
  juin: 6, jun: 6, june: 6,
  juillet: 7, juil: 7, jul: 7, july: 7,
  aout: 8, aou: 8, aug: 8, august: 8,
  septembre: 9, sept: 9, sep: 9, september: 9,
  octobre: 10, oct: 10, october: 10,
  novembre: 11, nov: 11, november: 11,
  decembre: 12, dec: 12, december: 12,
};

const plausibleYear = (y: number) => y >= 2000 && y <= 2100;
const at = (y: number, mo: number, d: number, h?: string, mi?: string, s?: string) => {
  if (!plausibleYear(y) || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const t = new Date(y, mo - 1, d, h !== undefined ? Number(h) : 12, mi !== undefined ? Number(mi) : 0, s !== undefined ? Number(s) : 0);
  return t.getDate() === d ? t.getTime() : null;
};

/**
 * Date en heure locale : ISO (`2026-11-20`, `2026-11-20 18:30`, `2026-11-20T17:30:00Z`),
 * française (`20/11/2026`, `20.11.2026`, `20-11-26 18h30`, `20 nov. 2026`), américaine si le
 * jour dépasse 12 (`11/20/2026`), ou horodatage Unix (secondes ou millisecondes).
 */
export function parseFlexibleDate(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const t = String(raw).trim();
  if (!t) return null;
  if (/^\d{10}(\.\d+)?$/.test(t) || /^\d{13}$/.test(t)) {
    const ms = t.length === 13 ? Number(t) : Math.round(Number(t) * 1000);
    return plausibleYear(new Date(ms).getFullYear()) ? ms : null;
  }
  const time = '(?:[ T,à]+(\\d{1,2})[:h](\\d{2})(?::(\\d{2}))?)?';
  let m = new RegExp(`^(\\d{4})-(\\d{1,2})-(\\d{1,2})${time}`).exec(t);
  if (m) {
    // Horodatage avec fuseau (« Z », « +01:00 ») : interprété par le moteur JS.
    if (/T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(t)) {
      const ms = Date.parse(t);
      if (Number.isFinite(ms)) return ms;
    }
    return at(Number(m[1]), Number(m[2]), Number(m[3]), m[4], m[5], m[6]);
  }
  m = new RegExp(`^(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4}|\\d{2})${time}`).exec(t);
  if (m) {
    let a = Number(m[1]);
    let b = Number(m[2]);
    const y = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    if (b > 12 && a <= 12) [a, b] = [b, a]; // MM/JJ/AAAA
    return at(y, b, a, m[4], m[5], m[6]);
  }
  const words = normalizeText(t).split(' ');
  for (let i = 0; i + 2 < words.length + 1; i++) {
    const d = Number(words[i]);
    const mo = MONTHS[words[i + 1] ?? ''];
    const y = Number(words[i + 2]);
    if (Number.isInteger(d) && mo && Number.isInteger(y)) {
      const tm = /(\d{1,2})[:h](\d{2})/.exec(t.slice(t.search(String(y)) + 4));
      return at(y, mo, d, tm?.[1], tm?.[2]);
    }
  }
  return null;
}

/** Durée en secondes : « 1:30 », « 01:02:03 », « 45 s », « 2 min 30 », « 13,8 » (secondes). */
export function parseDurationSec(raw: string | undefined | null): number | null {
  if (!raw) return null;
  // Minuscules sans accents, MAIS en gardant la décimale (« 13,8 s » → « 13.8 s », pas « 13 8 s »).
  const t = String(raw)
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/(\d),(\d)/g, '$1.$2');
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?$/.exec(String(raw).trim());
  if (clock) return clock[3] !== undefined ? Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]) : Number(clock[1]) * 60 + Number(clock[2]);
  const h = /(\d+(?:\.\d+)?) ?h(?!\w)/.exec(t);
  const min = /(\d+(?:\.\d+)?) ?(?:min|mn|m(?!\w))/.exec(t);
  const s = /(\d+(?:\.\d+)?) ?(?:s|sec|secondes?)(?!\w)/.exec(t);
  if (h || min || s) return Number(h?.[1] ?? 0) * 3600 + Number(min?.[1] ?? 0) * 60 + Number(s?.[1] ?? 0);
  return parseLooseNumber(String(raw));
}

/** Distance en mètres : « 100 m », « 5 km », « 5,2 » (km si `kmByDefault`). */
export function parseDistanceMeters(raw: string | undefined | null, kmByDefault = false): number | null {
  if (!raw) return null;
  const n = parseLooseNumber(raw);
  if (n === null) return null;
  const unit = normalizeText(String(raw));
  if (/\bkm\b/.test(unit)) return Math.round(n * 1000);
  if (/\d ?m\b|\bm\b|metres?/.test(unit)) return n;
  return kmByDefault ? Math.round(n * 1000) : n;
}

// ───────────────────────────── Découpage : CSV ─────────────────────────────

function splitDelimited(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const flush = () => {
    row.push(cell);
    if (row.some((x) => x.trim() !== '')) rows.push(row.map(cleanCell));
    row = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      flush();
    } else cell += c;
  }
  flush();
  return rows;
}

/** Retire les espaces et la neutralisation de formule de l'export (« '=… » → « =… »). */
const cleanCell = (c: string) => {
  const t = c.trim();
  return /^'[=+\-@]/.test(t) ? t.slice(1) : t;
};

/** Délimiteur le plus régulier sur les 10 premières lignes : `;`, `,` ou tabulation. */
export function detectDelimiter(text: string): ';' | ',' | '\t' {
  const lines = stripBom(text).split(/\r?\n/).filter((l) => l.trim()).slice(0, 10);
  let best: ';' | ',' | '\t' = ',';
  let bestScore = -1;
  for (const sep of [';', '\t', ','] as const) {
    const counts = lines.map((l) => {
      let n = 0;
      let quoted = false;
      for (const c of l) {
        if (c === '"') quoted = !quoted;
        else if (c === sep && !quoted) n++;
      }
      return n;
    });
    const first = counts[0] ?? 0;
    if (first === 0) continue;
    const regular = counts.filter((n) => n === first).length / counts.length;
    const score = regular * 10 + Math.min(first, 9) / 10;
    if (score > bestScore) {
      bestScore = score;
      best = sep;
    }
  }
  return best;
}

export function tablesFromCsv(text: string, name = 'CSV'): RawTable[] {
  const clean = stripBom(text);
  const rows = splitDelimited(clean, detectDelimiter(clean));
  return rows.length ? [withHeader(name, rows)] : [];
}

// ───────────────────────────── Découpage : JSON ─────────────────────────────

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
const isObject = (v: unknown): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isObjectArray = (v: unknown): v is Record<string, Json>[] => Array.isArray(v) && v.length > 0 && v.every(isObject);

/**
 * Explore récursivement un JSON : chaque liste d'objets devient un tableau ; les champs
 * simples des objets parents sont hérités par les lignes enfants (date et nom de la séance
 * sur chaque série, par ex.). L'en-tête d'une colonne est « liste parente + clé »
 * (« exercises name », « sets weight ») : le contexte lève l'ambiguïté des clés génériques.
 */
export function tablesFromJson(value: unknown, name = 'JSON'): RawTable[] {
  const groups = new Map<string, { header: string[]; rows: Record<string, string>[] }>();
  const emit = (path: string, cells: Record<string, string>) => {
    const g = groups.get(path) ?? { header: [], rows: [] };
    for (const k of Object.keys(cells)) if (!g.header.includes(k)) g.header.push(k);
    g.rows.push(cells);
    groups.set(path, g);
  };

  const simpleFields = (obj: Record<string, Json>, listKey: string, prefix = ''): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj)) {
      const key = `${listKey ? `${listKey} ` : ''}${prefix}${k}`.trim();
      if (v === null || v === undefined) continue;
      if (typeof v !== 'object') out[key] = String(v);
      else if (Array.isArray(v) && v.every((x) => typeof x !== 'object' || x === null)) out[key] = v.filter((x) => x !== null).join(', ');
      else if (isObject(v)) Object.assign(out, simpleFields(v, listKey, `${prefix}${k} `));
    }
    return out;
  };

  const walk = (obj: Record<string, Json>, listKey: string, inherited: Record<string, string>, path: string) => {
    const own = { ...inherited, ...simpleFields(obj, listKey) };
    const children = Object.entries(obj).filter(([, v]) => isObjectArray(v)) as [string, Record<string, Json>[]][];
    const nested = Object.entries(obj).filter(([, v]) => isObject(v) && Object.values(v).some(isObjectArray)) as [string, Record<string, Json>][];
    if (children.length === 0 && nested.length === 0) {
      if (listKey || Object.keys(own).length) emit(path || name, own);
      return;
    }
    for (const [k, list] of children) for (const child of list) walk(child, k, own, `${path}/${k}`);
    for (const [k, child] of nested) walk(child, listKey, own, `${path}/${k}`);
  };

  if (isObjectArray(value)) for (const item of value) walk(item, '', {}, '');
  else if (isObject(value)) walk(value, '', {}, '');

  return [...groups.entries()].map(([path, g]) => ({
    name: `${name}${path.replace(/\//g, ' › ') || ''}`,
    header: g.header,
    rows: g.rows.map((r) => g.header.map((h) => r[h] ?? '')),
  }));
}

// ───────────────────────────── Découpage : texte PDF ─────────────────────────────

/** Morceau de texte d'une page PDF (coordonnées PDF : `y` croît vers le haut). */
export interface PdfTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  page: number;
}

export interface PdfCell {
  text: string;
  x: number;
  right: number;
}

export interface PdfLine {
  page: number;
  y: number;
  cells: PdfCell[];
}

/**
 * Reconstruit les lignes (même `y`, à une demi-hauteur près) puis les cellules (morceaux
 * séparés par un blanc nettement plus large qu'une espace) à partir des positions X/Y.
 */
export function pdfItemsToLines(items: readonly PdfTextItem[]): PdfLine[] {
  const sorted = items.filter((i) => i.str.trim() !== '').sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  const lines: { page: number; y: number; height: number; items: PdfTextItem[] }[] = [];
  for (const item of sorted) {
    const line = lines.find((l) => l.page === item.page && Math.abs(l.y - item.y) <= Math.max(2, Math.min(l.height, item.height || l.height) * 0.5));
    if (line) line.items.push(item);
    else lines.push({ page: item.page, y: item.y, height: item.height || 10, items: [item] });
  }
  return lines
    .sort((a, b) => a.page - b.page || b.y - a.y)
    .map((l) => {
      const parts = l.items.sort((a, b) => a.x - b.x);
      const cells: PdfCell[] = [];
      for (const p of parts) {
        const charWidth = p.width / Math.max(1, p.str.length) || l.height * 0.5;
        const last = cells[cells.length - 1];
        const gap = last ? p.x - last.right : Infinity;
        if (last && gap <= Math.max(3, charWidth * 1.6)) {
          last.text += (gap > charWidth * 0.2 && !last.text.endsWith(' ') && !p.str.startsWith(' ') ? ' ' : '') + p.str;
          last.right = Math.max(last.right, p.x + p.width);
        } else cells.push({ text: p.str, x: p.x, right: p.x + p.width });
      }
      return { page: l.page, y: l.y, cells: cells.map((c) => ({ ...c, text: c.text.replace(/\s+/g, ' ').trim() })).filter((c) => c.text) };
    });
}

const FREE_SET = /^(.*?[a-zà-ÿ].*?)\s*[:–—-]?\s+(\d+)\s*[x×*]\s*(\d+)(?:\s*(?:reps?|réps?|rép\.?|répétitions?))?(?:\s*(?:@|à|a|avec)?\s*(\+?\d+(?:[.,]\d+)?)\s*(kg|lbs?))?\s*(?:\(?\s*rpe\s*(\d+(?:[.,]5)?)\s*\)?)?\s*$/i;
const FREE_METRIC = /(poids(?: de corps| corporel)?|masse grasse|body ?fat|bodyweight|body weight|weight)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(kg|%)?/gi;

/** Titre de séance tiré d'une ligne de contexte (« Séance du 20/11/2026 — Haut du corps » → « Haut du corps »). */
function contextTitle(text: string): string | null {
  const withoutDate = text
    .replace(/\b\d{4}-\d{1,2}-\d{1,2}(?:[ T]\d{1,2}[:h]\d{2})?\b/g, ' ')
    .replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}(?:\s*(?:à\s*)?\d{1,2}[:h]\d{2})?\b/g, ' ')
    .replace(/\b(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)\b/gi, ' ')
    .replace(new RegExp(`\\b\\d{1,2}\\s+(${Object.keys(MONTHS).join('|')})\\.?\\s+\\d{4}\\b`, 'gi'), ' ')
    .replace(/^\s*(s[ée]ance|entra[iî]nement|workout|session|bilan|training)\s*(du|de|le|of|:)?/i, ' ')
    .replace(/^[\s:–—\-|,.]+|[\s:–—\-|,.]+$/g, '')
    .trim();
  return withoutDate && /\p{L}/u.test(withoutDate) && withoutDate.length <= 60 ? withoutDate : null;
}

/**
 * Lignes PDF → tableaux. Un tableau commence à une ligne d'au moins deux cellules et se
 * poursuit tant que les lignes en ont au moins deux ; chaque cellule est rangée sous la
 * colonne d'en-tête la plus proche (centres, bornes à mi-chemin). Les lignes isolées servent
 * de contexte (date et titre de la séance, ajoutés aux lignes suivantes) ou sont lues en
 * texte libre (« Squat : 5 x 5 à 100 kg », « Poids : 80,4 kg »).
 */
export function pdfLinesToTables(lines: readonly PdfLine[], name = 'PDF'): RawTable[] {
  const tables: RawTable[] = [];
  const free: string[][] = [];
  const metrics: string[][] = [];
  let contextDate = '';
  let contextName = '';
  const profile = { height: '', sex: '', age: '', waist: '', neck: '', hip: '' };
  let i = 0;
  let tableNo = 0;

  const readContext = (text: string) => {
    const ts = parseFlexibleDate(text) ?? parseFlexibleDate(text.replace(/^[^\d]*?(?=\d)/, ''));
    const found = ts ?? findDateIn(text);
    if (found !== null) {
      contextDate = formatLocal(found);
      contextName = contextTitle(text) ?? '';
      return true;
    }
    return false;
  };

  const readFree = (text: string) => {
    const height = /(?<!tour de )\b(?:taille|height|stature)\s*[:=]?\s*(\d{3})\s*cm\b/i.exec(text);
    if (height) profile.height = height[1]!;
    const sex = /\bsexe\s*:\s*(homme|femme)\b/i.exec(text);
    if (sex) profile.sex = sex[1]!;
    // « \b » ne voit pas de limite de mot avant « â » (hors ASCII) : séparateur explicite.
    const age = /(?:^|[\s·,;])[âa]ge\s*:\s*(\d{2,3})\s*ans\b/i.exec(text);
    if (age) profile.age = age[1]!;
    const measures = /mensurations[^:]*:\s*taille\s*(\d+(?:[.,]\d)?)\s*·\s*cou\s*(\d+(?:[.,]\d)?)(?:\s*·\s*hanches\s*(\d+(?:[.,]\d)?))?/i.exec(text);
    if (measures) [profile.waist, profile.neck, profile.hip] = [measures[1]!, measures[2]!, measures[3] ?? ''];
    const set = FREE_SET.exec(text);
    if (set) {
      free.push([contextDate, contextName, set[1]!.trim(), set[2]!, set[3]!, set[4] ? `${set[4]} ${set[5] ?? 'kg'}` : '', set[6] ?? '']);
      return;
    }
    let weight = '';
    let fat = '';
    for (const m of text.matchAll(FREE_METRIC)) {
      const label = normalizeText(m[1]!);
      if (/grasse|fat/.test(label) || m[3] === '%') fat = m[2]!;
      else weight = m[2]!;
    }
    if ((weight || fat) && contextDate) metrics.push([contextDate, weight, fat]);
  };

  while (i < lines.length) {
    const line = lines[i]!;
    if (line.cells.length < 2) {
      const text = line.cells.map((c) => c.text).join(' ');
      if (!readContext(text)) readFree(text);
      i++;
      continue;
    }
    // Ligne de deux cellules « libellé : valeur » hors tableau (Date : 20/11/2026, Poids : 80 kg).
    const next = lines[i + 1];
    if (line.cells.length === 2 && (!next || next.cells.length < 2)) {
      const text = line.cells.map((c) => c.text).join(' ');
      if (!readContext(text)) readFree(text);
      i++;
      continue;
    }
    const block: PdfLine[] = [];
    while (i < lines.length && lines[i]!.cells.length >= 2) block.push(lines[i++]!);
    const anchors = block[0]!.cells.map((c) => (c.x + c.right) / 2);
    const column = (cell: PdfCell) => {
      const center = (cell.x + cell.right) / 2;
      let best = 0;
      for (let k = 1; k < anchors.length; k++) if (center > (anchors[k - 1]! + anchors[k]!) / 2) best = k;
      return best;
    };
    const grid = block.map((l) => {
      const row = anchors.map(() => '');
      for (const c of l.cells) {
        const k = column(c);
        row[k] = row[k] ? `${row[k]} ${c.text}` : c.text;
      }
      return row;
    });
    // Colonnes de contexte (date / titre de la séance) quand le tableau n'en porte pas.
    const table = withHeader(`${name} › tableau ${++tableNo}`, grid);
    if (contextDate) {
      table.header = table.header ? [...table.header, 'Date de la séance', 'Nom de la séance'] : null;
      table.rows = table.rows.map((r) => [...r, contextDate, contextName]);
    }
    tables.push(table);
  }
  if (free.length) tables.push({ name: `${name} › texte libre`, header: ['Date', 'Séance', 'Exercice', 'Séries', 'Reps', 'Poids', 'RPE'], rows: free });
  if (metrics.length) tables.push({ name: `${name} › mesures`, header: ['Date', 'Poids de corps', 'Masse grasse'], rows: metrics });
  if (Object.values(profile).some(Boolean)) {
    tables.push({
      name: `${name} › profil`,
      header: ['Taille (cm)', 'Sexe', 'Âge', 'Tour de taille (cm)', 'Tour de cou (cm)', 'Tour de hanches (cm)'],
      rows: [[profile.height, profile.sex, profile.age, profile.waist, profile.neck, profile.hip]],
    });
  }
  return tables;
}

/** Première date lisible au milieu d'un texte (« Bilan du lundi 20 novembre 2026 »). */
function findDateIn(text: string): number | null {
  const candidates = [
    /\d{4}-\d{1,2}-\d{1,2}(?:[ T]\d{1,2}[:h]\d{2})?/,
    /\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}(?:\s*(?:à\s*)?\d{1,2}[:h]\d{2})?/,
    new RegExp(`\\d{1,2}\\s+(?:${Object.keys(MONTHS).join('|')})\\.?\\s+\\d{4}(?:\\s*(?:à\\s*)?\\d{1,2}[:h]\\d{2})?`, 'i'),
  ];
  for (const re of candidates) {
    const m = re.exec(text.normalize('NFD').replace(/\p{Diacritic}/gu, ''));
    if (m) {
      const ts = parseFlexibleDate(m[0].replace(/\s*à\s*/, ' '));
      if (ts !== null) return ts;
    }
  }
  return null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const formatLocal = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// ───────────────────────────── En-têtes ─────────────────────────────

/** Alias d'en-tête par champ (normalisés). Le premier groupe est fort, le second faible. */
const ALIASES: Record<FieldId, { strong: string[]; weak: string[] }> = {
  date: { strong: ['date', 'jour', 'day', 'datetime', 'timestamp', 'horodatage', 'date de la seance', 'started at', 'start time', 'start date', 'debut'], weak: ['start', 'time', 'created at', 'when'] },
  sessionName: { strong: ['seance', 'session', 'workout', 'entrainement', 'training', 'nom de la seance', 'workout name', 'session name', 'routine', 'programme'], weak: ['title', 'titre', 'name', 'nom', 'plan'] },
  exerciseName: { strong: ['exercice', 'exercise', 'exercise name', 'nom de l exercice', 'mouvement', 'movement', 'lift', 'exercice nom'], weak: ['name', 'nom', 'libelle', 'label'] },
  setNumber: { strong: ['serie', 'series', 'set', 'sets', 'set number', 'set order', 'n serie', 'numero de serie', '#', 'no'], weak: ['ordre', 'order', 'index'] },
  weight: { strong: ['poids', 'weight', 'charge', 'load', 'kg', 'weight kg', 'poids kg', 'charge kg', 'lbs', 'weight lbs'], weak: ['masse'] },
  reps: { strong: ['reps', 'rep', 'repetitions', 'repetition', 'nb reps', 'nombre de repetitions', 'reps count'], weak: ['nb', 'count', 'fois'] },
  rpe: { strong: ['rpe', 'effort', 'difficulte', 'ressenti effort', 'rir'], weak: ['intensite', 'intensity'] },
  bodyWeight: { strong: ['poids de corps', 'poids corporel', 'body weight', 'bodyweight', 'pesee', 'masse corporelle', 'poids du corps', 'weight body'], weak: ['poids', 'weight', 'masse', 'kg'] },
  bodyFat: { strong: ['masse grasse', 'body fat', 'bodyfat', 'graisse', 'fat', '% gras', 'taux de graisse', 'mg %', 'body fat %'], weak: ['mg', '%'] },
  notes: { strong: ['note', 'notes', 'commentaire', 'commentaires', 'comment', 'comments', 'remarque', 'remarques', 'memo'], weak: ['description', 'details', 'info'] },
  addedWeight: { strong: ['lest', 'added weight', 'ballast', 'surcharge', 'poids ajoute', 'extra weight'], weak: [] },
  duration: { strong: ['duree', 'duration', 'temps', 'chrono', 'seconds', 'secondes', 'duration seconds', 'temps s'], weak: ['time', 'sec'] },
  distance: { strong: ['distance', 'distance m', 'distance km', 'metres', 'meters', 'km'], weak: ['m'] },
  category: { strong: ['categorie', 'category', 'type d exercice', 'equipment', 'equipement', 'materiel'], weak: ['type'] },
  muscle: { strong: ['muscle', 'muscles', 'muscle principal', 'primary muscle', 'groupe musculaire', 'muscle group', 'target'], weak: ['zone', 'cible'] },
};

const FIELDS = Object.keys(ALIASES) as FieldId[];

const containsPhrase = (header: string, phrase: string) => ` ${header} `.includes(` ${phrase} `);

/**
 * Note d'en-tête (0 à 1). Les en-têtes JSON portent leur liste parente (« exercises name ») :
 * une clé générique (« name ») prend le sens de sa liste (exercice, séance).
 */
export function headerScore(field: FieldId, rawHeader: string): number {
  const h = normalizeText(rawHeader);
  if (!h) return 0;
  const { strong, weak } = ALIASES[field];
  const words = h.split(' ');
  const last = words[words.length - 1] ?? '';
  const context = words.slice(0, -1).join(' ');
  let score = 0;
  for (const a of strong) {
    if (h === a) score = Math.max(score, 1);
    else if (containsPhrase(h, a)) score = Math.max(score, a.length >= 4 || a === 'rpe' || a === 'kg' || a === 'set' ? 0.8 : 0.6);
    else if (a.length >= 5 && h.startsWith(a)) score = Math.max(score, 0.6);
  }
  for (const a of weak) {
    if (h === a) score = Math.max(score, 0.45);
    else if (last === a || containsPhrase(h, a)) score = Math.max(score, 0.35);
  }
  // Clé générique sous une liste parlante : « exercises name » → exercice, « workouts title » → séance.
  if (['name', 'nom', 'title', 'titre', 'label', 'libelle'].includes(last) && context) {
    const ctxIsExercise = /exerci|mouvement|movement|lift/.test(context);
    const ctxIsSession = /seance|session|workout|entrainement|training|routine|programme/.test(context);
    if (field === 'exerciseName' && ctxIsExercise) score = Math.max(score, 0.95);
    if (field === 'sessionName' && ctxIsSession && !ctxIsExercise) score = Math.max(score, 0.95);
    if (field === 'sessionName' && ctxIsExercise) score = Math.min(score, 0.2);
    if (field === 'exerciseName' && ctxIsSession && !ctxIsExercise) score = Math.min(score, 0.2);
  }
  // « exercises » seul (liste de chaînes) ou « sets weight » : le sens vient de la clé finale.
  if (field === 'bodyWeight' && /exerci|sets?\b|serie/.test(context)) score = Math.min(score, 0.2);
  if (field === 'weight' && /body|corps|corporel|pesee/.test(h)) score = Math.min(score, 0.3);
  if (field === 'reps' && /serie|set/.test(h) && !/rep/.test(h)) score = 0;
  return score;
}

// ───────────────────────────── Contenu ─────────────────────────────

interface CellFeatures {
  empty: boolean;
  date: boolean;
  number: number | null;
  integer: boolean;
  kg: boolean;
  lb: boolean;
  percent: boolean;
  clock: boolean;
  durationUnit: boolean;
  distanceUnit: boolean;
  repsUnit: boolean;
  setsTimesReps: boolean;
  plus: boolean;
  letters: boolean;
  length: number;
}

function features(raw: string): CellFeatures {
  const t = raw.trim();
  const n = normalizeText(t);
  const number = parseLooseNumber(t);
  const pureNumber = /^[-+]?\d[\d\s  '.,]*$/.test(t);
  return {
    empty: t === '',
    date: !pureNumber || /^\d{10}$|^\d{13}$/.test(t) ? parseFlexibleDate(t) !== null : false,
    number,
    integer: number !== null && Number.isInteger(number),
    kg: /\d\s*kg\b/i.test(t),
    lb: /\d\s*lbs?\b/i.test(t),
    percent: /%/.test(t),
    clock: /^\d{1,2}:\d{2}(:\d{2})?$/.test(t),
    durationUnit: /\d\s*(s|sec|min|mn|h)\b/i.test(t) && !/kg/i.test(t),
    distanceUnit: /\d\s*(m|km)\b/i.test(t),
    repsUnit: /\d\s*(reps?|réps?|rép|x)(?![\p{L}])/iu.test(t),
    setsTimesReps: /^\d+\s*[x×]\s*\d+$/i.test(t),
    plus: /^\+\s*\d/.test(t),
    letters: /\p{L}/u.test(n.replace(/\b(kg|lbs?|reps?|s|min|km|m)\b/g, '')),
    length: t.length,
  };
}

const share = (cells: CellFeatures[], test: (c: CellFeatures) => boolean) => {
  const filled = cells.filter((c) => !c.empty);
  return filled.length ? filled.filter(test).length / filled.length : 0;
};

/** Note de contenu (0 à 1) d'une colonne pour un champ, sur ses 5 premières valeurs. */
export function contentScore(field: FieldId, samples: readonly string[], known: ReadonlySet<string> = new Set()): number {
  const cells = samples.slice(0, 5).map(features);
  if (cells.every((c) => c.empty)) return 0;
  const isNum = (c: CellFeatures) => c.number !== null && !c.date && !c.letters;
  const text = (c: CellFeatures) => c.letters && !c.date && c.number === null;
  switch (field) {
    case 'date':
      return share(cells, (c) => c.date);
    case 'weight':
      return share(cells, (c) => (isNum(c) || c.kg || c.lb) && c.number! >= 0 && c.number! <= 500 && !c.percent && !c.clock) * (cells.some((c) => c.kg || c.lb) ? 0.9 : 0.5);
    case 'bodyWeight':
      return share(cells, (c) => (isNum(c) || c.kg) && c.number! >= 30 && c.number! <= 250 && !c.percent) * (cells.some((c) => c.kg) ? 0.6 : 0.45);
    case 'reps':
      return Math.max(
        share(cells, (c) => c.setsTimesReps) * 0.9,
        share(cells, (c) => (isNum(c) || c.repsUnit) && c.integer && c.number! >= 1 && c.number! <= 100 && !c.kg) * (cells.some((c) => c.repsUnit) ? 0.9 : 0.5),
      );
    case 'rpe':
      return share(cells, (c) => isNum(c) && c.number! >= 1 && c.number! <= 10 && (c.number! * 2) % 1 === 0) * 0.35;
    case 'setNumber': {
      const values = cells.filter((c) => !c.empty).map((c) => c.number);
      const sequential = values.length > 1 && values.every((v, i) => v !== null && (i === 0 ? v <= 2 : v === values[i - 1]! + 1 || v === 1));
      return share(cells, (c) => isNum(c) && c.integer && c.number! >= 1 && c.number! <= 20) * (sequential ? 0.6 : 0.3);
    }
    case 'bodyFat':
      return share(cells, (c) => c.percent && c.number !== null && c.number >= 2 && c.number <= 70) * 0.9;
    case 'duration':
      return share(cells, (c) => c.clock || c.durationUnit) * 0.9;
    case 'distance':
      return share(cells, (c) => c.distanceUnit) * 0.85;
    case 'exerciseName': {
      const named = share(cells, text);
      const recognized = samples.slice(0, 5).filter((s) => known.has(normalizeText(s))).length / Math.max(1, samples.slice(0, 5).filter((s) => s.trim()).length);
      return Math.min(1, named * 0.45 + recognized * 0.55);
    }
    case 'sessionName': {
      const named = share(cells, text);
      const values = samples.slice(0, 5).filter((s) => s.trim());
      const repeated = values.length > 1 && new Set(values).size < values.length ? 0.15 : 0;
      return named * 0.3 + repeated;
    }
    case 'notes':
      return share(cells, (c) => c.letters && !c.date) * (cells.some((c) => c.length > 18) ? 0.45 : 0.15);
    case 'category':
    case 'muscle':
      return share(cells, text) * 0.1;
    case 'addedWeight':
      return share(cells, (c) => c.plus && c.number !== null) * 0.6;
    default:
      return 0;
  }
}

// ───────────────────────────── En-tête présent ? ─────────────────────────────

/** Une ligne est un en-tête si elle est surtout textuelle et nomme au moins un champ connu. */
export function looksLikeHeader(cells: readonly string[]): boolean {
  const filled = cells.filter((c) => c.trim());
  if (filled.length === 0) return false;
  const textual = filled.filter((c) => {
    const f = features(c);
    return f.letters && !f.date && (f.number === null || /^[^\d]*\(?\s*(kg|lbs?|%|s|m|km)\s*\)?$/i.test(c.replace(/\d+/g, '')));
  });
  const named = filled.filter((c) => FIELDS.some((f) => headerScore(f, c) >= 0.6));
  return textual.length / filled.length >= 0.6 && named.length >= 1;
}

function withHeader(name: string, rows: string[][]): RawTable {
  const [first, ...rest] = rows;
  return first && looksLikeHeader(first) ? { name, header: first, rows: rest } : { name, header: null, rows };
}

// ───────────────────────────── Correspondance colonnes → champs ─────────────────────────────

export type ColumnMapping = Partial<Record<FieldId, number>>;

/**
 * Note chaque couple (colonne, champ) — 65 % en-tête, 35 % contenu, ou contenu seul sans
 * en-tête — puis retient les meilleurs couples, chaque colonne et chaque champ une seule fois.
 */
export function mapColumns(table: RawTable, options: AnalyzeOptions = {}): ColumnMapping {
  const width = Math.max(table.header?.length ?? 0, ...table.rows.slice(0, 20).map((r) => r.length));
  const known = new Set((options.knownExercises ?? []).map(normalizeText));
  const candidates: { col: number; field: FieldId; score: number }[] = [];
  for (let col = 0; col < width; col++) {
    const samples = table.rows
      .map((r) => r[col] ?? '')
      .filter((v) => v.trim())
      .slice(0, 5);
    for (const field of FIELDS) {
      const h = table.header ? headerScore(field, table.header[col] ?? '') : 0;
      const c = contentScore(field, samples, known);
      // Contenu incompatible (en-tête « date » sans aucune date lisible…) : note réduite.
      const score = table.header ? (h > 0 ? h * 0.65 + c * 0.35 - (samples.length && c === 0 && contentMatters(field) ? 0.2 : 0) : c * 0.6) : c;
      if (score >= (table.header ? 0.3 : 0.27)) candidates.push({ col, field, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const mapping: ColumnMapping = {};
  const used = new Set<number>();
  for (const { col, field } of candidates) {
    if (used.has(col) || mapping[field] !== undefined) continue;
    mapping[field] = col;
    used.add(col);
  }
  // Sans colonne « exercice », un poids est une pesée ; avec, c'est une charge.
  if (mapping.exerciseName === undefined && mapping.weight !== undefined && mapping.bodyWeight === undefined && mapping.reps === undefined) {
    mapping.bodyWeight = mapping.weight;
    delete mapping.weight;
  }
  if (mapping.exerciseName !== undefined && mapping.bodyWeight !== undefined && mapping.weight === undefined) {
    const h = table.header?.[mapping.bodyWeight] ?? '';
    if (headerScore('bodyWeight', h) < 0.6) {
      mapping.weight = mapping.bodyWeight;
      delete mapping.bodyWeight;
    }
  }
  // Dans un tableau de séries, une pesée exige un en-tête explicite (« 1RM estimé (kg) » n'en est pas une).
  if (mapping.exerciseName !== undefined) {
    for (const f of ['bodyWeight', 'bodyFat'] as const) {
      if (mapping[f] !== undefined && headerScore(f, table.header?.[mapping[f]!] ?? '') < 0.6) delete mapping[f];
    }
  }
  return mapping;
}

const contentMatters = (f: FieldId) => f === 'date' || f === 'bodyFat';

/**
 * Types de données d'un tableau, selon les champs reconnus. Une liste d'exercices (sans
 * date ni mesure) exige un en-tête qui nomme clairement l'exercice : « Nom ; Ville » n'en
 * est pas une.
 */
export function classifyTable(mapping: ColumnMapping, hasRows = true, exerciseHeaderIsClear = true): DataKind[] {
  if (!hasRows) return [];
  const kinds: DataKind[] = [];
  const hasDate = mapping.date !== undefined;
  const hasSetData = ['weight', 'reps', 'duration', 'addedWeight', 'distance', 'setNumber'].some((f) => mapping[f as FieldId] !== undefined);
  if (mapping.exerciseName !== undefined && hasDate && hasSetData) kinds.push('workouts');
  if (hasDate && (mapping.bodyWeight !== undefined || mapping.bodyFat !== undefined)) kinds.push('bodyMetrics');
  if (mapping.exerciseName !== undefined && kinds.length === 0 && !hasDate && exerciseHeaderIsClear) kinds.push('exercises');
  return kinds;
}

// ───────────────────────────── Plan d'import ─────────────────────────────

const SESSION_GAP_MS = 4 * 3_600_000;

/** Analyse des tableaux → séances, pesées et exercices prêts à importer. */
export function buildImportPlan(tables: readonly RawTable[], options: AnalyzeOptions = {}): ImportPlan {
  const plan: ImportPlan = { sessions: [], metrics: [], exercises: [], sections: [], skippedRows: 0, heightCm: null, profile: {} };
  const setRows: (CsvSetRow & { title: string; order: number })[] = [];
  const metricsByDay = new Map<string, CsvBodyMetric>();
  const exercises = new Map<string, ExerciseDraft>();
  let order = 0;

  for (const table of tables) {
    const rows = table.rows.filter((r) => r.some((c) => c.trim()));
    const mapping = mapColumns({ ...table, rows }, options);
    // Profil (V11, V11.1) : taille, sexe, âge, mensurations, hors notation des autres champs.
    const profileCols = readProfileColumns(table.header ?? [], rows, plan.profile);
    for (const [field, col] of Object.entries(mapping)) if (profileCols.has(col)) delete mapping[field as FieldId];
    // Échauffement (V11.5.1) : colonne dédiée (export CSV) ou « Échauff. » dans la colonne Série (bilan PDF).
    const warmupCol = (table.header ?? []).findIndex((h) => /^(echauffement|echauff|warm ?up)$/.test(normalizeText(h)));
    for (const [field, col] of Object.entries(mapping)) if (col === warmupCol) delete mapping[field as FieldId];
    // Cardio (V12.2) : inclinaison, niveau, calories, fréquence cardiaque, hors notation des autres champs.
    const cardioCols = cardioColumns(table.header ?? []);
    const cardioSet = new Set(Object.values(cardioCols));
    for (const [field, col] of Object.entries(mapping)) if (cardioSet.has(col)) delete mapping[field as FieldId];
    plan.heightCm = plan.profile.heightCm ?? null;
    const exerciseHeader = mapping.exerciseName !== undefined ? (table.header?.[mapping.exerciseName] ?? '') : '';
    const kinds = classifyTable(mapping, rows.length > 0, headerScore('exerciseName', exerciseHeader) >= 0.6);
    if (profileCols.size > 0 && Object.keys(plan.profile).length > 0) kinds.push('profile');
    const label = (col: number | undefined) => (col === undefined ? undefined : (table.header?.[col]?.trim() || `colonne ${col + 1}`));
    plan.sections.push({
      name: table.name,
      kinds,
      mapping: Object.fromEntries(Object.entries(mapping).map(([f, c]) => [f, label(c)])) as SectionReport['mapping'],
      rows: rows.length,
    });
    if (kinds.length === 0) {
      plan.skippedRows += rows.length;
      continue;
    }
    const cell = (r: string[], f: FieldId) => (mapping[f] !== undefined ? (r[mapping[f]!] ?? '').trim() : '');
    const weightHeader = normalizeText(label(mapping.weight) ?? '');
    const lbs = /\blbs?\b/.test(weightHeader);
    const kmByDefault = /\bkm\b/.test(normalizeText(label(mapping.distance) ?? ''));
    const durationInMinutes = /\bmin\b|minutes/.test(normalizeText(label(mapping.duration) ?? ''));

    for (const r of rows) {
      const ts = parseFlexibleDate(cell(r, 'date'));
      const exercise = cell(r, 'exerciseName');
      let used = false;

      if (kinds.includes('bodyMetrics') && ts !== null) {
        const bw = parseLooseNumber(cell(r, 'bodyWeight'));
        const fat = parseLooseNumber(cell(r, 'bodyFat'));
        const key = dayKey(ts);
        const previous = metricsByDay.get(key);
        const weightKg = bw !== null && bw >= 20 && bw <= 400 ? bw : (previous?.weightKg ?? null);
        if (weightKg !== null) {
          const note = [!kinds.includes('workouts') ? cell(r, 'notes') : '', fat !== null && fat > 0 && fat < 80 ? `Masse grasse ${String(fat).replace('.', ',')} %` : '']
            .filter(Boolean)
            .join(' · ');
          metricsByDay.set(key, { date: key, weightKg: Math.round(weightKg * 10) / 10, note: note || previous?.note || '' });
          used = true;
        }
      }

      if (kinds.includes('workouts') && exercise && ts !== null) {
        const repsCell = cell(r, 'reps');
        const times = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(repsCell);
        let reps = times ? Number(times[2]) : parseLooseNumber(repsCell);
        const rawWeight = cell(r, 'weight');
        let weightKg = parseLooseNumber(rawWeight);
        if (weightKg !== null && (lbs || /\dlbs?\b|\d\s+lbs?\b/i.test(rawWeight))) weightKg = Math.round(weightKg * 0.45359237 * 4) / 4;
        let duration = parseDurationSec(cell(r, 'duration'));
        if (duration !== null && durationInMinutes && !/[:sm]/i.test(cell(r, 'duration'))) duration *= 60;
        const distance = parseDistanceMeters(cell(r, 'distance'), kmByDefault);
        let added = parseLooseNumber(cell(r, 'addedWeight'));
        // « +10 kg » dans la colonne de charge : du lest (tractions, dips…), pas une charge.
        if (added === null && /^\+\s*\d/.test(rawWeight)) {
          added = weightKg;
          weightKg = null;
        }
        const rpe = parseLooseNumber(cell(r, 'rpe'));
        if (reps !== null && reps < 0) reps = null;
        if (weightKg !== null && weightKg < 0) weightKg = null;
        if (reps === null && weightKg === null && duration === null && distance === null && added === null) {
          plan.skippedRows++;
          continue;
        }
        // « Séries » qui vaut un nombre de séries (ligne de synthèse « 4 × 8 à 80 kg ») : développée.
        const setCell = parseLooseNumber(cell(r, 'setNumber'));
        const count = times ? Number(times[1]) : setCell !== null && setCount(rows, mapping, r, label(mapping.setNumber)) ? setCell : 1;
        const base: CsvSetRow = {
          at: ts,
          exercise,
          category: cell(r, 'category'),
          muscle: cell(r, 'muscle'),
          weightKg,
          addedWeightKg: added,
          reps: reps === null ? null : Math.round(reps),
          durationSec: duration,
          distanceMeters: distance,
          rpe: rpe !== null && rpe >= 1 && rpe <= 10 ? Math.round(rpe) : null,
          ...((warmupCol >= 0 && isWarmupCell(r[warmupCol])) || /^echauff/.test(normalizeText(cell(r, 'setNumber'))) ? { isWarmup: true } : {}),
          ...(readCardio(r, cardioCols) ? { cardio: readCardio(r, cardioCols)! } : {}),
        };
        for (let k = 0; k < Math.min(Math.max(1, Math.round(count)), 20); k++) setRows.push({ ...base, title: cell(r, 'sessionName') || 'Séance importée', order: order++ });
        used = true;
      }

      if (kinds.includes('exercises') && exercise && !exercises.has(normalizeText(exercise))) {
        exercises.set(normalizeText(exercise), { name: exercise, category: cell(r, 'category'), muscle: cell(r, 'muscle') });
        used = true;
      } else if (kinds.includes('exercises') && exercise) used = true;

      if (!used) plan.skippedRows++;
    }
  }

  // Regroupement en séances : même titre, même jour, moins de 4 h entre deux séries.
  setRows.sort((a, b) => a.at - b.at || a.order - b.order);
  for (const { title, order: _order, ...row } of setRows) {
    const last = plan.sessions[plan.sessions.length - 1];
    if (last && last.title === title && dayKey(last.startedAt) === dayKey(row.at) && row.at - last.endedAt <= SESSION_GAP_MS) {
      last.rows.push(row);
      last.endedAt = Math.max(last.endedAt, row.at);
    } else plan.sessions.push({ title, startedAt: row.at, endedAt: row.at, rows: [row] });
  }
  plan.metrics = [...metricsByDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  plan.exercises = [...exercises.values()];
  return plan;
}

/**
 * La colonne « séries » est-elle un nombre de séries (à développer) plutôt qu'un numéro de
 * série ? Oui si chaque exercice d'une même date n'apparaît qu'une fois.
 */
function setCount(rows: readonly string[][], mapping: ColumnMapping, row: readonly string[], header = ''): boolean {
  if (mapping.setNumber === undefined || mapping.exerciseName === undefined) return false;
  // En-tête singulier ou numéroté (« Série », « Série n° », « N° série », « Set #ʼ) : un numéro, jamais un nombre.
  // (Une suite de tableau sur une nouvelle page peut ne contenir qu'une série d'un exercice : « 6 » = 6e série.)
  const h = normalizeText(header);
  if (h && !/^(nb |nombre de |nombre d |total )?(series|sets)$/.test(h)) return false;
  // Même jour (pas même minute : chaque série a son heure) et même exercice.
  const day = (r: readonly string[]) => {
    const ts = mapping.date !== undefined ? parseFlexibleDate(r[mapping.date]) : null;
    return ts === null ? '' : dayKey(ts);
  };
  const key = (r: readonly string[]) => `${day(r)}|${normalizeText(r[mapping.exerciseName!] ?? '')}`;
  const k = key(row);
  return rows.filter((r) => key(r) === k).length === 1;
}


// ───────────────────────────── Profil (V11.1) ─────────────────────────────

const PROFILE_COLUMNS: { key: keyof ImportedProfile; header: RegExp; min: number; max: number }[] = [
  { key: 'heightCm', header: /^(taille|height|stature)( cm)?$/, min: 100, max: 250 },
  { key: 'ageYears', header: /^(age|age ans|age years)$/, min: 12, max: 100 },
  { key: 'waistCm', header: /^(tour de taille|waist|waist circumference)( cm)?$/, min: 40, max: 200 },
  { key: 'neckCm', header: /^(tour de cou|neck|neck circumference)( cm)?$/, min: 20, max: 70 },
  { key: 'hipCm', header: /^(tour de hanches?|hips?|hip circumference)( cm)?$/, min: 50, max: 200 },
];

/** Lit les colonnes de profil d'un tableau (dernière valeur valide) ; renvoie leurs index. */
function readProfileColumns(header: readonly string[], rows: readonly string[][], out: ImportedProfile): Set<number> {
  const used = new Set<number>();
  header.forEach((raw, col) => {
    const h = normalizeText(raw);
    if (/^(sexe|sex|genre|gender)$/.test(h)) {
      used.add(col);
      for (const r of rows) {
        const v = normalizeText(r[col] ?? '');
        if (/^(homme|h|male|m|man)$/.test(v)) out.sex = 'male';
        else if (/^(femme|f|female|woman|w)$/.test(v)) out.sex = 'female';
      }
      return;
    }
    const spec = PROFILE_COLUMNS.find((c) => c.header.test(h));
    if (!spec) return;
    used.add(col);
    for (const r of rows) {
      const n = parseLooseNumber(r[col]);
      if (n !== null && n >= spec.min && n <= spec.max) (out as Record<string, number>)[spec.key] = spec.key === 'heightCm' || spec.key === 'ageYears' ? Math.round(n) : Math.round(n * 10) / 10;
    }
  });
  return used;
}

// ───────────────────────────── Fichiers ─────────────────────────────

export interface FileAnalysis {
  fileName: string;
  format: SourceFormat;
  /** `backup` : sauvegarde TrackLab complète (remplace tout après confirmation). */
  kind: 'backup' | 'data' | 'unknown';
  plan: ImportPlan;
  /** Types de données détectés dans tout le fichier. */
  kinds: DataKind[];
}

const emptyPlan = (): ImportPlan => ({ sessions: [], metrics: [], exercises: [], sections: [], skippedRows: 0, heightCm: null, profile: {} });

function finish(fileName: string, format: SourceFormat, plan: ImportPlan): FileAnalysis {
  const kinds = [...new Set(plan.sections.flatMap((s) => s.kinds))];
  const found = plan.sessions.length + plan.metrics.length + plan.exercises.length > 0 || Object.keys(plan.profile).length > 0;
  return { fileName, format, kind: found ? 'data' : 'unknown', plan, kinds };
}

export const isTrackLabBackup = (raw: unknown) => isObject(raw) && raw.app === 'TrackLab';

export function analyzeCsvText(text: string, fileName: string, options: AnalyzeOptions = {}): FileAnalysis {
  return finish(fileName, 'csv', buildImportPlan(tablesFromCsv(text, fileName), options));
}

export function analyzeJsonValue(raw: unknown, fileName: string, options: AnalyzeOptions = {}): FileAnalysis {
  if (isTrackLabBackup(raw)) return { fileName, format: 'json', kind: 'backup', plan: emptyPlan(), kinds: ['workouts', 'bodyMetrics', 'exercises'] };
  return finish(fileName, 'json', buildImportPlan(tablesFromJson(raw, fileName), options));
}

export function analyzePdfItems(items: readonly PdfTextItem[], fileName: string, options: AnalyzeOptions = {}): FileAnalysis {
  return finish(fileName, 'pdf', buildImportPlan(pdfLinesToTables(pdfItemsToLines(items), fileName), options));
}

export function formatOf(file: { name: string; type: string }): SourceFormat | null {
  if (/\.json$/i.test(file.name) || file.type.includes('json')) return 'json';
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return 'pdf';
  if (/\.(csv|tsv|txt)$/i.test(file.name) || /csv|tab-separated|text\/plain/.test(file.type)) return 'csv';
  return null;
}

// ───────────────────────────── Rapport ─────────────────────────────

export interface ImportTotals {
  workouts: number;
  sets: number;
  metrics: number;
  exercisesCreated: number;
  duplicates: number;
  /** Champs du profil repris du fichier (V11.1), seulement ceux qui n'étaient pas renseignés : « taille 178 cm »… */
  profile?: string[];
}

const KIND_LABELS: Record<DataKind, string> = { workouts: 'séances', bodyMetrics: 'biométrie', exercises: 'exercices', profile: 'profil' };
const FORMAT_LABELS: Record<SourceFormat, string> = { json: 'JSON', csv: 'CSV', pdf: 'PDF' };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

/** « bilan.pdf — PDF · séances + biométrie » (ou « format non reconnu »). */
export function describeFile(a: FileAnalysis): string {
  const what = a.kind === 'backup' ? 'sauvegarde TrackLab complète' : a.kinds.length ? a.kinds.map((k) => KIND_LABELS[k]).join(' + ') : 'aucune donnée reconnue';
  return `${a.fileName} — ${FORMAT_LABELS[a.format]} · ${what}`;
}

/** « 3 séances (24 séries), 12 pesées biométriques, 2 exercices importés. 1 élément déjà présent, ignoré. » */
export function formatImportTotals(t: ImportTotals): string {
  const parts = [`${plural(t.workouts, 'séance')}${t.sets ? ` (${plural(t.sets, 'série')})` : ''}`, plural(t.metrics, 'pesée biométrique', 'pesées biométriques'), plural(t.exercisesCreated, 'exercice')];
  let text = `${parts.join(', ')} importés.`;
  if (t.duplicates) text += ` ${plural(t.duplicates, 'élément déjà présent', 'éléments déjà présents')}, ignoré${t.duplicates > 1 ? 's' : ''}.`;
  if (t.profile?.length) text += ` Profil complété : ${t.profile.join(', ')}.`;
  return text;
}

/**
 * Champs du profil à reprendre d'un fichier importé (V11.1) : uniquement ceux qui ne sont pas
 * déjà renseignés sur l'appareil (l'import complète, il ne remplace jamais).
 */
export function profilePatch(
  current: { heightCm: number | null; sex: 'male' | 'female' | null; ageYears: number | null; waistCm: number | null; neckCm: number | null; hipCm: number | null },
  found: ImportedProfile,
): { values: ImportedProfile; changes: string[] } {
  const values: ImportedProfile = {};
  const changes: string[] = [];
  const num = (n: number) => String(n).replace('.', ',');
  if (found.heightCm && current.heightCm === null) {
    values.heightCm = found.heightCm;
    changes.push(`taille ${found.heightCm} cm`);
  }
  if (found.sex && current.sex === null) {
    values.sex = found.sex;
    changes.push(`sexe ${found.sex === 'male' ? 'homme' : 'femme'}`);
  }
  if (found.ageYears && current.ageYears === null) {
    values.ageYears = found.ageYears;
    changes.push(`âge ${found.ageYears} ans`);
  }
  for (const [key, label] of [
    ['waistCm', 'tour de taille'],
    ['neckCm', 'tour de cou'],
    ['hipCm', 'tour de hanches'],
  ] as const) {
    const v = found[key];
    if (v && current[key] === null) {
      values[key] = v;
      changes.push(`${label} ${num(v)} cm`);
    }
  }
  return { values, changes };
}
