import type { GithubWriter, RowRef } from "../answers.types.ts";
import type { LedgerHandle } from "./ledger.types.ts";

/** The ledger a command writes its steps to and reads them back from. */
export type Ledger = Pick<LedgerHandle, "append" | "read">;

/** What a command prints, and how it ended: done, already done, refused or failed. */
export type Outcome = { outcome: "done" | "already" | "refused" | "failed"; say: string };

/** One verb on one row for one message of the chairman's. */
export type Job = { direction: string; request: string; ref: string; extra?: Record<string, unknown> };

/** The job a command performs: its parsed flags, its row, message ref and words, with the ledger and GitHub writer. */
export type PerformJob = { values: FlagValues; row: RowRef; ref: string; text: string; ledger: Ledger; github: GithubWriter; };

/** One message of the chairman's that a record is for: its row, its ref and its words. */
export type ChairmanMessage = { row: RowRef; ref: string; text: string; };

/** The ports a recorder writes through: its ledger and its GitHub writer. */
export type RecorderOptions = { ledger: Ledger; github: GithubWriter; };

/** Where a command's failure line goes: the command's name and its error stream. */
export type FailureSink = { name: string; err: (line: string) => void; };

/** The fields of a check on a chairman message: its ref, its words (null when they are not his) and whether an unverified sender is accepted. */
export type MessageCheckInput = { ref: string; text: string | null; unverified?: "accept"; };

/** A chairman message that checks out: when he said it, his words, and who sent it. */
export type AcceptedMessage = { ok: true; at: string; words: string | null; from: string | null; };

/** A chairman message that does not check out, and why. */
export type RefusedMessage = { ok: false; why: string; };

/** The result of checking a chairman message. */
export type MessageCheck = AcceptedMessage | RefusedMessage;

/** A step a command writes: its name and the write that makes it. */
export type StepWrite = [string, () => Promise<void>];

/** What `carryOut` writes: the job, its steps, and the steps already recorded. */
export type CarryOutOptions = { ledger: Ledger; job: Job; steps: StepWrite[]; done: Set<string>; };

/** The fields a step's ledger line adds to the job's. */
export type StepFields = { step: string; failedStep?: string; };

/** The row as GitHub holds it now: its labels, or the reason it could not be read. */
export type RowRead = { labels: string[]; } | { refusal: string; };

/** What `finished` reports: the row written to, the step that failed if any, and the verb of success. */
export type FinishedOptions = { row: RowRef; step: string | null; verb: string; };

/** What `alreadyDone` reports: the row and the verb. */
export type AlreadyDoneOptions = { row: RowRef; verb: string; };

/** The fields of the comment `recordComment` writes. */
export type RecordCommentOptions = { ref: string; at: string; words: string; };

/** The fields `takeIn` writes for a chairman message, in a test. */
export type TakeInOptions = { ref?: string; updateId?: number; };

/** The options a fake GitHub is made with, in a test. */
export type FakeGithubOptions = { failOnce?: string[]; readFails?: boolean; };

/** A run that was refused: its exit code, and the GitHub calls it made (none). */
export type RefusedRun = { code: number; github: { calls: unknown[] }; };

/** The option values `parseArgs` answers with, by the option's name. */
export type FlagValues = Record<string, string | boolean | (string | boolean)[] | undefined>;

/** The two ways a process reaches GitHub without the writer it was handed: the programs on its PATH, and `fetch`. */
export type WayOut = { path: string; fetch: typeof globalThis.fetch };

/** Something a test runs while the ways out of the process are watched. */
export type WatchedWork<Result> = () => Promise<Result>;
