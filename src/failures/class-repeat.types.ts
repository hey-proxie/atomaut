import type { FakeRow } from "../plugins/fakes/code-host-rows.ts";
import type { spawn } from "node:child_process";
import type { ClassRow } from "../class-repeat/class-row-filing.types.ts";
import type { FailureClass } from "../class-repeat/failure-class-index.types.ts";
import type { DecisionDependencies } from "../decisions/decision-provider.types.ts";
import type { HostConfig } from "../host/host-config.ts";
import type { ClosedRowTitled } from "../plugins/contracts/code-host-rows-classes.types.ts";
import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import type { ClassMatch } from "./class-match.types.ts";

/** The fields of a closed row the tests give: its number, its labels, how long before the read it closed, and what else differs from the defaults. */
export type ClosedRowFields = { number: number; labels: string[]; agoMs: number; over?: Partial<FakeRow>; };


/** What a caller may inject into `readClassRepeat`: every field after `now` is opt-in, and absent means not done. */
export type ClassRepeatIo = {
  root?: string, read?: (path: string) => string, now?: number,
  ledgerPath?: string, readLedger?: (path: string) => string, fileRow?: (argv: string[]) => string, statePath?: string, session?: string, log?: (line: string) => void,
  /** The labelling of rows nobody classed (#4633). OPT-IN like `fileRow`: absent means the listing is not read and nothing is asked. */
  match?: MatchIo,
};

/** What one row is when it is asked about: its number and title, never its body. */
export type UnclassedRow = { number: number, title: string };

/** The rows already asked about, by number: when each was asked, the label given (or null), and its outcome once known. */
export type Asked = Record<string, { at: number, label: string | null, outcome?: "kept" | "removed" }>;

/** The match io: where the rows asked about are remembered, how a batch is asked, and how a label's outcome is recorded. */
export type MatchIo = { statePath: string, ask: (repository: string, rows: UnclassedRow[]) => void, outcome: (row: number, isKept: boolean) => void };

/** The match io with the clock and the log of one tick. */
export type MatchTick = MatchIo & { now: number, log?: (line: string) => void };

/** A closed row as the tick lists it, with its title. */
export type ListedRow = ClosedRowTitled;

/** What the classifying child is given: the runner, the repository, the index, the decision dependencies, the memory path, the clock and the log. */
export type ClassifyIo = { run: RowsRun, repo: string, index: FailureClass[], deps: DecisionDependencies, statePath: string, now?: () => number, log?: (line: string) => void };

/** Runs one code-host listing with its arguments and returns what it printed. */
export type ClassRepeatRun = (arguments_: string[]) => string;

/** Reads the text of the file at a path. */
export type FileRead = (path: string) => string;

/** A read that could not be done, with the reason. */
export type { Unreadable } from "../lib/unreadable.types.ts";

/** The text of the failure-class index, as read from its file. */
export type IndexText = { text: string };

/** The closed-row repeats: the runner, the repository, the index and the clock. */
export type ClosedRepeatsOptions = { run: RowsRun; repo: string; index: FailureClass[]; now: number; };

/** The closed rows of every class with a recent instance, noted by number into the map of rows. */
export type NoteLabelRowsOptions = { run: RowsRun; repo: string; byNumber: Map<number, ClassRow>; ids: Set<string> };

/** The closed rows of one class, noted by number into the map of rows. */
export type NoteClassRowsOptions = { run: RowsRun; repo: string; byNumber: Map<number, ClassRow>; id: string };

/** The ledger's repeats: its path, its reader, the clock and the failure-class index. */
export type LedgerRepeatsOptions = { ledgerPath: string, read: FileRead, now: number, index: FailureClass[] };

/** The tick's half that asks: the runner, the repository, the match io of the tick and the log. */
export type AskForRowsOptions = { run: RowsRun; repo: string; tick: MatchTick; log: (line: string) => void; };

/** One applied label whose outcome is now known: the remembered entry, its key, whether it was kept or removed, and the recorder. */
export type RecordSettledOptions = { entry: Asked[string]; key: number; kind: "kept" | "removed"; outcome: MatchTick["outcome"] };

/** The live match io: the host, the decision switches, the memory and log paths, and the child spawner. */
export type LiveMatchOptions = { host: Readonly<HostConfig>, switches: Readonly<Record<string, boolean | undefined>>, statePath: string, logPath?: string, spawnChild?: typeof spawn };

/** The repository and rows a classifying child was given. */
export type ClassifyArgv = { repo: string, rows: UnclassedRow[] };

/** One row the child labels: its runner, repository, index, decision dependencies, memory path, clock and log. */
export type LabelOneRowOptions = { row: UnclassedRow; run: RowsRun; repo: string; index: FailureClass[]; deps: DecisionDependencies; statePath: string; now: () => number; log: (line: string) => void; };

/** The label put on one row: its repository, the row, the label (or null for none), the runner and the log. */
export type ApplyLabelOptions = { repo: string; row: UnclassedRow; label: string | null; run: RowsRun; log: (line: string) => void; };

/** What is remembered about one row asked about: the memory path, the row, the clock, the label applied and the log. */
export type RememberAskedOptions = { statePath: string; row: UnclassedRow; now: () => number; applied: string | null; log: (line: string) => void; };

/** The class a new incident is matched to, as the label to apply (null for none-of-these). */
export type ClassifiedIncident = ClassMatch & { label: string | null };

/** The options of the fake read of the class repeats: how the tracker fails, the index text, and the clock. */
export type FactOptions = { how?: TrackerHow; index?: string; now?: number };

/** How the fake code host's tracker misbehaves: a listing that is not a list of rows, or the message every listing throws. */
export type TrackerHow = { notAListing?: boolean; fail?: string; };
