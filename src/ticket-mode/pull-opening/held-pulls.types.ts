/** One change of a pull request's hold on purpose, as `held-pulls.jsonl` keeps it: whether it is held now, why, who asked (null for the run itself), and when (ISO). */
export type HeldPullLine = Readonly<{ url: string; held: boolean; reason: string; who: string | null; at: string }>;

/** The newest line of each address in a record, and why part of it could not be read, when it could not. */
export type HeldPullsRead = Readonly<{ pulls: ReadonlyMap<string, HeldPullLine>; problem: string | null }>;
