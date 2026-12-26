/** A line of the ticket that the plan reads narrower: the line as quoted, the narrower reading, and why. */
export type Narrowing = Readonly<{ line: string; reads: string; why: string }>;

/** The narrowings a plan names, or why the plan is refused. */
export type PlannedNarrowings = Readonly<{ narrowings: Narrowing[] }> | Readonly<{ refusal: string }>;

/** One entry of the plan's section as it is read: the quoted line and the fields found under it. */
export type DraftNarrowing = { line: string; reads?: string; why?: string };

/** The entries read so far from one plan's section, or why the section is refused. */
export type SectionDrafts = Readonly<{ drafts: DraftNarrowing[] }> | Readonly<{ refusal: string }>;

/** What the judge says of one narrowing: whether the ticket still delivers what it is for, with one sentence. */
export type Judgement = Readonly<{ verdict: "keeps" | "gives-up"; why: string }>;

/** What the judge is asked about: the ticket's title and description as read fresh, and the narrowings not on it yet. */
export type JudgeRequest = Readonly<{ title: string; description: string; narrowings: readonly Narrowing[] }>;

/** A line under an entry, and the entry it belongs to when there is one. */
export type FieldRead = Readonly<{ text: string; draft: DraftNarrowing | undefined }>;

/** One entry of the judge's reply, as the JSON gives it. */
export type ReplyEntry = Readonly<{ n?: unknown; verdict?: unknown; why?: unknown }>;

/** The judge's reply, as the JSON gives it. */
export type Reply = Readonly<{ narrowings?: unknown }>;
