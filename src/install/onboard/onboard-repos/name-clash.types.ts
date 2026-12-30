/** A ticked answer to a pick, with the sentence about a clash in it when there is one. */
export type AskedPicks = { picked: string[]; clash: string | null };

/** Finds what is wrong with the picks, as a sentence, or null when nothing is. */
export type ClashOf = (picked: readonly string[]) => string | null;

/** A repository's name and `owner/name`, as a clash names them. */
export type ClashCandidate = { name: string; fullName: string };
