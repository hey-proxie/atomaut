import type { RunAnswer } from "./answers.types.ts";
import type { FixRow } from "./stall.types.ts";

/** A GET of one REST path, as `gh api <path>` parses it. */
export type Github = { api: (path: string) => Promise<unknown> };

/** The GitHub reads, and the repository they are asked of. */
export type Repository = { github: Github; repo: string };

/** A file's path, and nothing else. */
export type PathOption = { path: string };

/** The completion record `work-tick.ts` writes. */
export type CompletionOption = { recordPath: string };

/** The options of `readFleetRoster`: where the two files are, the clock, and how old a reading may be. */
export type FleetRosterOptions = { statePath: string; capturesPath: string; now: number; maxAgeMs?: number; };

/** Who `fleet-watch` saw answer and who it did not, by name, with the time the reading was taken. */
export type FleetRoster = { up: string[]; down: string[]; polledAt: number; };

/** The roster file `fleet-watch` stamps: every worker, with the time it was last seen. */
export type FleetCaptures = { workers: Record<string, unknown> };

/** One worker entry of the roster file, with the poll's clock when it last answered. */
export type CapturedWorker = { seenAt: number };

/** The roster file's write time, and where it is, for the errors. */
export type RosterSource = { wroteAt: number; capturesPath: string };

/** One worker of the roster, and whether it answered the last poll. */
export type RosterEntry = { name: string; answered: boolean };

/** What `fleet-watch` last wrote: the workers not ready and since when, and the time the file was written. */
export type FleetStateReading = { state: Record<string, number>; writtenAt: number; };

/** The time the work-tick unit last completed a tick. */
export type TickReading = { at: number };

/** A row waiting for a session to take it. */
export type WaitingRow = { number: number };

/** Anything that carries GitHub labels. */
export type LabelledItem = { labels?: unknown };

/** Runs a systemd command, and gives its output. */
export type Systemctl = (argv: string[]) => Promise<string>;

/** The options of `createReaders`: what the readers are bound to. */
export type ReadersOptions = {
  github: Github; repo: string; stateDir: string; fleetStatePath: string; fleetDriftPath: string; unit: string | undefined; systemctl: Systemctl; completionPath: string; ledgerPath?: string;
};

/** The ledger and the incident key whose episode start is asked for. */
export type EpisodeQuery = { ledgerPath: string; key: string; };

/** The repository and the incident key of a fix row. */
export type FixRowQuery = Repository & { key: string; };

/** The fix row an incident has, with the label of the session holding it, when one does. */
export type FixRowReading = (FixRow & { holder?: string; }) | null;

/** The newest comment an org account left on a row. */
export type OrgComment = NonNullable<FixRow["comment"]>;

/** A row of a repository, by its number. */
export type RowRef = Repository & { number: number; };

/** A row of a repository, by its number, and how many comments it has. */
export type RowCommentsQuery = RowRef & { count: number; };

/** The options of `readGateUnit`: the unit and how it is read. */
export type GateUnitOptions = { unit: string | undefined; systemctl: Systemctl; recordPath: string; };

/** The repository and the state directory the CI runs are read for. */
export type CiRunsQuery = Repository & { stateDir: string; };

/** The failed runs to read annotations of, and the state directory that caches them. */
export type RunAnnotationsQuery = Repository & { runs: RunAnswer[]; stateDir: string; };

/** The annotations read so far, by run id, and how many failed runs are still unread. */
export type RunAnnotations = { known: AnnotationCache; unreadCount: number; };

/** One failed run, as the GitHub runs listing gives it. */
export type RunRef = Repository & { run: RunAnswer; };

/** The annotation messages kept for each run id. */
export type AnnotationCache = Record<string, string[]>;

/** The repository and the workflow whose trunk runs are read. */
export type TrunkRunsQuery = Repository & { workflow?: string; };

/** One case of a red `main`: when it went red, how long ago that was, the trunk runs, and how many messages the case expects. */
export type RedMainCase = { redSince: number; minutes: number; trunk: unknown[]; expected: number; };

/** A mirrored drift record before it is checked. */
export type UncheckedDrift = {
  checkedAt?: unknown; differences?: unknown; carryLost?: unknown; firstSeenAt?: unknown; unreadable?: unknown; reachable?: unknown; total?: unknown;
};

/** A mirrored drift record whose own fields are checked; each difference is checked as it is read. */
export type DriftRecord = {
  checkedAt: string; differences: Record<string, unknown>[]; carryLost: string[]; firstSeenAt: string | null; unreadable: string | null; reachable: number; total: number;
};
