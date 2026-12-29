import type { Note } from './model';

export function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [];
}

/** Простой полнотекстовый поиск: все слова запроса должны найтись, название и теги важнее. */
export function searchNotes(notes: readonly Note[], query: string): Note[] {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0) return [...notes];
  return notes
    .map((note) => {
      const title = tokenize(note.title);
      const tags = tokenize(note.tags.join(' '));
      const body = tokenize(note.body);
      let score = 0;
      for (const term of terms) {
        if (title.includes(term)) score += 4;
        else if (tags.includes(term)) score += 2;
        else if (body.includes(term)) score += 1;
        else return null;
      }
      return { note, score };
    })
    .filter((hit): hit is { note: Note; score: number } => hit !== null)
    .sort((a, b) => b.score - a.score || b.note.updatedAt - a.note.updatedAt)
    .map((hit) => hit.note);
}
