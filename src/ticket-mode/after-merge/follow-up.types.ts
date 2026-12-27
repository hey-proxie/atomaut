/** What of a check says its follow-up: the writer request it was filed by, or that none is filed. Neither is there while it is undecided. */
export type HeldFollowUp = { followUp?: string; hasNoFollowUp?: true };

/** `T` as it is written where its follow-up is decided as none: `followUp: null`, and no `hasNoFollowUp`. */
export type WrittenNone<T> = Omit<T, "followUp" | "hasNoFollowUp"> & Readonly<{ followUp: null }>;

/** `T` as the checks file and the board's answers write it. */
export type Written<T> = T | WrittenNone<T>;

/** `T` as it is held where its follow-up was read as none. */
export type HeldNone<T> = Omit<WrittenNone<T>, "followUp"> & Readonly<{ hasNoFollowUp: true }>;
