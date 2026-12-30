/** A declared row as the lookup reads it: its number, state, labels and the last reopen. */
export type DeclaredRowReading = { number: number; state: string; labels: string[]; reopenedAt: string | null; };
