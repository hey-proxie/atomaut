import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";

/** A workflow run on main as the reading takes it: its conclusion (`null` while in flight), its creation time and its ids. */
export type MainRun = { conclusion: string | null; created_at: string; databaseId?: number; id?: number; };

/** A run with a conclusion that may be missing, as the window read takes it. */
export type ConcludedRun = { conclusion: string | null; created_at: string; };

/** A red window on main: when it opened, when it closed (`null` while open), its length in hours and whether it is still open. */
export type MainWindow = { since: string; until: string | null; hours: number; open: boolean; };

/** The windows of main and the counts that go with them. */
export type WindowSequence = {
  windows: MainWindow[];
  examined: number; pageBeginsMidRed: boolean;
};

/** Main's colour and how long since its last success, or why it cannot say. */
export type MainColour = {
    readable: boolean; red: boolean; since: string | null; hours: number | null;
    atLeast: boolean; firstFailing: string | null; why: string | null;
    windows: MainWindow[];
    examined: number; pageBeginsMidRed: boolean; inFlight?: number;
};

/** The arguments of `mainColour`: the repository, and optionally the workflow, the clock and the function that runs `gh`. */
export type MainColourArguments = { repo: string; workflow?: string; now?: Date; run?: RowsRun; };

/** The runs on main that a read returned, or the reason it could not read them. */
export type MainRunsRead = { runs: MainRun[]; } | { why: string; };

/** The arguments of reading a workflow's runs on main. */
export type MainRunsArguments = { repo: string; workflow: string; run: RowsRun; };

/** The window sequence and the in-flight count, which a green or a red colour both carry. */
export type SequenceAndInFlight = { sequence: WindowSequence; inFlight: number; };

/** The arguments of a red colour: the completed runs and the context its first failing assertion needs. */
export type RedColourArguments = SequenceAndInFlight & { completed: MainRun[]; now: Date; repo: string; run: RowsRun; };

/** The arguments of the red streak's start: the completed runs and the context its first failing assertion needs. */
export type StreakArguments = { completed: MainRun[]; now: Date; repo: string; run: RowsRun; };

/** The arguments of the stopped check: the newest run's creation time and main's tip date, and the lag that counts as stopped. */
export type RunsStoppedArguments = { newestRunAt: string; mainTipAt: string | null; lagHours?: number; };

/** The arguments of the first failing assertion: the repository, and optionally the function that runs `gh`. */
export type FailingAssertionArguments = { repo: string; run?: RowsRun; };
