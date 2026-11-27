/**
 * Note de bilan (V9) : aperçu d'une ligne pour la liste du Carnet. Fonction pure, testée.
 */
export function noteExcerpt(note: string | null | undefined, max = 90): string | null {
  const flat = note?.replace(/\s+/g, ' ').trim();
  if (!flat) return null;
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}
