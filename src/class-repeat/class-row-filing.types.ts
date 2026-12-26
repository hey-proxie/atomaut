import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import type { FailureClass } from "./failure-class-index.types.ts";

/** A CLOSED row and the class ids its `class:` labels name; `closedAt` is epoch ms */
export type ClassRow = { number: number, closedAt: number | null, classes: string[] };

/** A ledger kind seen with two or more DISTINCT refs (`repeatsIn`), `refs` oldest first, and when the newest of them was recorded (epoch ms) */
export type LedgerRepeat = { classKey: string, refs: string[], newestAt: number };

/** What one class's filing came to: the row it was filed as (`filed`) and the occurrence that row covers (`covers`, see `newestOccurrence`), or the reason `row-file` refused */
export type Filing = { filed: string, covers: string } | { refused: string };

/**
 * `unreadable` is a refused read of the labels or the file and says why: it is never "no repeats". `ledger` is the failure ledger's repeats (#4450), or `{ unreadable }` for a ledger
 * that is there and cannot be read; OMITTED when the caller does not ask. `filings` is what `fileClassRepeats` did this tick, by class id; OMITTED when the caller files nothing.
 */
export type ClassRepeatFact = { index: FailureClass[], rows: ClassRow[], ledger?: LedgerRepeat[] | { unreadable: string }, filings?: Record<string, Filing> } | { unreadable: string };

/** The index and rows, and the ledger's repeats, that the class rows are filed for */
export type ClassRepeatInput = { index: FailureClass[], rows: ClassRow[], ledger?: LedgerRepeat[] | { unreadable: string } };

/**
 * `rows` newest first (by close time, then by number); `entry` is `null` for a label naming no class. `events` are the distinct refs the failure ledger holds for the class, oldest first,
 * and `eventsNewestAt` when the newest was recorded (`null` when there are none): an event is an occurrence that never became a row (#4450).
 */
export type ClassGroup = { id: string, entry: FailureClass | null, rows: ClassRow[], events: string[], eventsNewestAt: number | null };

/** The memory file of the classes filed: the row and the occurrence each class was filed as, by class id */
export type Remembered = Record<string, { row: string, covers: string, at: string }>;

/** The run, the repository, the row filer, the time and the memory file that filing a class repeat needs */
export type FilingIo = { run: RowsRun, repo: string, fileRow: (argv: string[]) => string, now: number, statePath?: string, session?: string, log?: LogSink };

/** Where a line of the class-repeat reading is written */
export type LogSink = (line: string) => void;

/** The error a refused `row-file` call threw: `execFileSync` puts the exit status and the stderr on it */
export type RowFileError = { stderr?: unknown, status?: unknown };

/** The parts of a class row body that the sections are written from */
export type ClassBodyParts = { group: ClassGroup; entry: FailureClass; guard: string };

/** A filing that landed this tick, as the class id and what the memory file keeps for it */
export type LandedFiling = [string, Remembered[string]];

/** The newest occurrence of a class group: when it happened and the key that names it */
export type NewestOccurrence = { at: number | null, key: string };
