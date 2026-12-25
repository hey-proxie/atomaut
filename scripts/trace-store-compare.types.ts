/** Which of the two checkouts a run is of. */
export type Side = "before" | "after";

/** How much of the store a run ingests: `light` for the quick pass, `hourly` for the clock's own run. */
export type Mode = "light" | "hourly";

/** What one run took: its wall and CPU seconds, its peak memory in MB, and the bytes it wrote in MB. */
export type Figures = { wall: number; cpu: number; peakMb: number; writtenMb: number; };

/** What one child is asked: one run of one checkout's ingest over one copy of the store. */
export type Request = { checkout: string; action: "index" | "ingest"; storePath: string; inputs: Inputs; now: number; };

/** The files and settings one ingest reads from the snapshot: the transcript roots, the ledgers and logs, and the time it reads from. */
export type Inputs = { root: string; codexRoot: string; ledgerFile: string; ghLedgers: string[]; deferralLogs: string[]; promptLogs: string[]; servedLogs: string[]; rowRepo: string; since: number; };

/** The duplicate ids a run found, with how many more lines it found beyond them. */
export type Found = { duplicates: [string, number][]; extra: number; };

/** What a child answers: its figures and what it found. */
export type Answer = Figures & Found;

/** One run's copy of the store, and the answer of the run over it. */
export type Run = { store: string; answer: Answer; };

/** The live files one comparison reads. */
export type Live = { store: string; home: string; cache: string; };

/** What both sides of one comparison share. `moved` is each live path with its place in the snapshot. */
export type Comparison = { live: Live; checkouts: Record<Side, string>; work: string; inputs: Inputs; moved: [string, string][]; now: number; };

/** The snapshot being taken. */
export type Snapshot = { into: string; moved: [string, string][]; };

/** The part of the inputs that is no file: the time the transcripts are taken from, and the rows' repository. */
export type SnapshotSettings = { since: number; rowRepo: string; };

/** One folder of transcripts to take into the snapshot: its name there, and the time from which its files are taken. */
export type TranscriptFolder = { name: string; since: number; };

/** A function that reads from an open file descriptor. */
export type FileReader = (fd: number) => void;
