/** A stored open row whole, as `rows --json` prints it. `labels` is the names in stored order, `null` when the store has no list; `body` is the stored text, `null` (never "") when it has none. */
export type StoredRow = { number: unknown; title: string; labels: string[] | null; body: string | null; };

/** What a read of a snapshot gives: its items and the instant they were read, or the reason it cannot be read. */
export type SnapshotRead =
  | { ok: true; source: string; readAtMs: number; items: string[]; stored?: StoredRow[]; }
  | { ok: false; source: string; reason: string; };

/** An item's number and title as the store or a read gives them, either of which may be missing. */
export type NumberAndTitle = { number?: unknown; title?: unknown; };

/** A stored row's fields as the store holds them, each not yet checked. */
export type StoredRowFields = { number?: unknown; title?: unknown; labels?: unknown; body?: unknown; };

/** What a run of the command reads the time, the environment and the checkout from, each defaulted. */
export type MainOptions = { nowMs?: number; env?: NodeJS.ProcessEnv; root?: string; };

/** What a printed read is made of: the argument, the read or its refusal, whether --json was asked, and the instant ages are measured from. */
export type PrintReadOptions = { what: string; read: SnapshotRead | string; json: boolean; nowMs: number; };

/** What a store is read with: the argument, the arguments after the command name, the repository and the instant ages are measured from. */
export type ReadStoreOptions = { what: string; rest: readonly string[]; repo: string; nowMs: number; };

/** A directory, named by its path. */
export type DirectoryOption = { dir: string; };

/** An error a read caught, as the call threw it. */
export type CaughtError = { error: unknown; };

/** The store a read is taken from: what to read, the state directory, the repository the caller has checked and the instant ages are measured from. */
export type OpenStoreOptions = { what: string; stateDir: string; repo: string; nowMs: number; };

/** The shape of a successful read, which tells it apart from a failed one. */
export type OkReadShape = { ok: true; };

/** A kept reads file and the repository whose open rows are read from it. */
export type PathAndRepository = { path: string; repo: string; };

/** The kept reads file as it was parsed: each repository's kept rows, not yet checked. */
export type KeptReadsFile = { kept: KeptRepositories; };

/** The reads kept for each repository, by name. `null` when the file holds that. */
export type KeptRepositories = Readonly<Record<string, KeptRepository | undefined>> | null;

/** What is kept for one repository: its open rows, when the gate has read them whole. */
export type KeptRepository = { rows?: KeptOpenRows } | null;

/** The kept open rows of one repository and the instant they were read, each checked before it is used. */
export type KeptOpenRows = { rows?: StoredRowFields[]; readAt?: number };

/** A store file, the repository whose pull requests are read, and the instant ages are measured from. */
export type PathRepositoryAndTime = { path: string; repo: string; nowMs: number; };
