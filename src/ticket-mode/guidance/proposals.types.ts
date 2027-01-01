/** A decision waiting for an owner: an answer a person gave, where, and what it replaces (`supersedes`) or only repeats (`adds`, that decision's id). */
export type Proposal = Readonly<{
  id: string;
  /** The repository's name in the host file's `clones`. */
  repo: string;
  ticket: string;
  question: string;
  answer: string;
  /** The escalation list id the question had, when it had one. */
  escalation?: string;
  /** The tickets it was answered on. */
  sources: readonly string[];
  /** The day of the answer, `YYYY-MM-DD`. */
  date: string;
  /** When it was proposed, in milliseconds. */
  at: number;
  supersedes: readonly string[];
  adds?: string;
}>;

/** A person's answer, as it is proposed. */
export type Answering = Pick<Proposal, "repo" | "ticket" | "question" | "answer" | "escalation"> & Readonly<{ stateDir: string; url: string; today: string; now: number }>;

/** How an answer stands to the decisions there are. */
export type Standing = Pick<Proposal, "adds" | "supersedes"> & Readonly<{ taken: readonly string[] }>;

/** Where an accepted proposal is written, and what the owner says of its scope and review. */
export type Acceptance = Readonly<{ root: string; paths?: readonly string[]; labels?: readonly string[]; reviewBy?: string }>;

/** A proposal an owner accepts, with the host file's clone of its repository when it has one. */
export type Accepted = Readonly<{ proposal: Proposal; clone: string | undefined }>;

/** The proposals waiting, and the id of the one a new answer replaces. */
export type Replacing = Readonly<{ open: readonly Proposal[]; replacing?: string }>;
