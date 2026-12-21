const MAX_ORDER_NOTES_LENGTH = 1000;
const NOTE_SEPARATOR = ' | ';

/**
 * Merges a new note into an order's existing notes without ever erasing prior notes.
 * - Blank incoming note preserves existing notes untouched.
 * - Duplicate exact segments are skipped.
 * - Enforces the server validation limit (1000 chars) by keeping the most recent text.
 */
export function mergeOrderNotes(
  existingNotes: string | undefined,
  newNote: string | undefined
): string | undefined {
  const existing = (existingNotes ?? '').trim();
  const incoming = (newNote ?? '').trim();

  if (!incoming) {
    return existing || undefined;
  }

  if (!existing) {
    return incoming.length > MAX_ORDER_NOTES_LENGTH
      ? incoming.slice(-MAX_ORDER_NOTES_LENGTH)
      : incoming;
  }

  const segments = existing.split(NOTE_SEPARATOR).map(s => s.trim()).filter(Boolean);
  if (segments.includes(incoming)) {
    return existing.length > MAX_ORDER_NOTES_LENGTH
      ? existing.slice(-MAX_ORDER_NOTES_LENGTH)
      : existing;
  }

  const combined = `${existing}${NOTE_SEPARATOR}${incoming}`;
  if (combined.length <= MAX_ORDER_NOTES_LENGTH) {
    return combined;
  }

  return combined.slice(-MAX_ORDER_NOTES_LENGTH);
}
