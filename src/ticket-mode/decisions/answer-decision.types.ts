/** What the entry records: the question the run asked as the board held it, the answer the person gave as they gave it, whom it is from and the day (`YYYY-MM-DD`). */
export type AnsweredDecision = Readonly<{ question: string; answer: string; who: string; date: string }>;

/** A decision a person records with no question before it (A11-467's `add_decision`): its text, whom it is from and the day (`YYYY-MM-DD`). */
export type RecordedDecision = Readonly<{ text: string; who: string; date: string }>;

/** A description with an entry added: the description, whether the entry was added (false when it was there already), and the heading it stands under. */
export type WithEntry = Readonly<{ description: string; added: boolean; heading: string }>;
