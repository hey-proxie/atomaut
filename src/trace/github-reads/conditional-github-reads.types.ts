/** The reduced answer GitHub gave, the ETag it came with, and when it was last used. */
export type Validated = { etag: string; value: unknown; used: number };

/** The kept validators by request path: the store a run reads, the conditional reader answers from and writes to, and the run saves back. */
export type Validators = Map<string, Validated>;

/** The reply to one GET: its status, the ETag it came with (or null), and the parsed body (null for a 304). */
export type Reply = { status: number; etag: string | null; body: unknown };

/** One GET of `path`, conditional when an ETag is given. A 304 has `body` null; a failure THROWS. */
export type Ask = (path: string, etag: string | null) => Reply;

/** The counts of the reads made by one conditional reader: the GETs asked, and those answered by a 304. */
export type ReadCounts = { asked: number; notModified: number; };

/** Counts one read in the field it belongs to. */
export type Tally = (field: keyof ReadCounts) => void;

/** Turns a GitHub body into the small thing worth keeping. */
export type BodyReducer<Kept = unknown> = (body: unknown) => Kept;

/** What is read of a branch: its head commit. */
export type BranchReply = { commit?: { sha?: string } };

/** Turns the head of `main` in a repository into its sha. */
export type HeadReader = (repository: string) => string;

/** The inputs of a conditional reader: the validators kept so far, the GET itself, and the time of the run. */
export type ConditionalReaderInput = { held: Validators; ask: Ask; now: number; };

/** The inputs of one read that sends a kept validator. */
export type ValidatedRead = { held: Validators; ask: Ask; now: number; tally: Tally; path: string; reduce: BodyReducer; };

/** The inputs of an answer taken from a kept validator. */
export type KeptAnswer = { path: string; kept: Validated | undefined; now: number; tally: Tally; };

/** The inputs of one read that sends no validator. */
export type UnvalidatedRead<Kept> = { ask: Ask; tally: Tally; path: string; reduce: BodyReducer<Kept>; };

/** The inputs of saving the validators: the directory they are kept in, the validators to keep, and the time of the run. */
export type ValidatorSave = { out: string; held: Validators; now: number; };

/** The inputs of a `gh api -i` reply's parse: its text, its error stream, the request, and the ETag sent. */
export type ReplyText = { stdout: string; stderr: string; path: string; sent: string | null; };
