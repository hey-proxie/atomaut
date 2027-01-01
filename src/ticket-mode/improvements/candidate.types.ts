/** The patch file a candidate is made of, the checkout it is tried on and the folder its clone goes in; `at` is the base when it is not the checkout's `HEAD`. */
export type CandidateAsk = Readonly<{ source: string; patch: string; work: string; at?: string }>;

export type CloneAsk = Readonly<{ source: string; work: string }>;

/** A clone at its base, with the brief's source there. */
export type OpenClone = Readonly<{ clone: string; base: string; brief: string }>;

/** A passage to add: the sentence it goes `after`, and what it says. */
export type Addition = Readonly<{ after: string; add: string }>;

/** A candidate: the clone that holds both commits, the one file changed, the passage added to it and the diff. */
export type MadeCandidate = Readonly<{ clone: string; base: string; candidate: string; path: string; passage: string; diff: string }>;

/** What the two briefs are written from: the candidate, a folder to write in and the dependencies the versions read. */
export type BriefAsk = Readonly<{ made: MadeCandidate; work: string; modules: string }>;

/** What git says when it refuses. */
export type GitFailure = Readonly<{ stderr?: unknown }>;
