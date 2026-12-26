import type { readSwitches } from "../decisions/decision-provider.ts";
import type { outsideTrunkOnHost } from "../outside/outside-trunk.ts";
import type { ClosedRowDependencies } from "../routes/route-outcome.types.ts";
import type { RouteOutcome } from "../routes/route-outcome.ts";
import type { ClosedRow } from "../trace/reports/haiku-tier-report.types.ts";
import type { TraceEvent } from "../trace/store.ts";

/** The host's switches as the pass reads them. */
export type RouteOutcomeSwitches = ReturnType<typeof readSwitches>;
/** What the pass is handed. Each read is injected, so a test needs no network and no store. */
export type RouteOutcomePassInput = {
  /** The gate's own condition for the closed-row pass: herdr's listing is complete. `false` is not asked, and says nothing (the claim-label pass has said it). */
  listed: boolean;
  /** The decision log's path and the clock, as `recordClosedRow` takes them; `switches` is resolved by the caller, once, so a host with the use off asks GitHub nothing. */
  record: ClosedRowDependencies & { switches: RouteOutcomeSwitches };
  /** The rows closed in `[from, to]`, each with its closing pull request. Throws when the read was refused. */
  closedRows: (from: number, to: number) => ClosedRow[];
  /** The trace store's events about these pull requests (their `gh:<repo>#<n>:` id prefixes) and every compaction, asked only when a row closed within {@link GRACE_MS} is owed an outcome; `null` when it could not be read. */
  events: (prefixes: readonly string[]) => TraceEvent[] | null;
};
/** What one pass wrote: the outcomes it recorded by row, and how many rows are still owed. */
export type RouteOutcomePassResult = { written: { row: number; outcome: RouteOutcome }[]; owed: number };
/** What the store says of one closing pull request. */
export type PullReading = { state: "merged"; rejections: number } | { state: "closed" } | { state: "undecided" };
/** The host's `gh` runner: an argument list in, its output out. */
export type RouteOutcomeGh = (commandArguments: string[]) => string;
/** The host's switches reader. */
export type RouteOutcomeSwitchesReader = () => Readonly<Record<string, boolean | undefined>>;
/** The options of the host's pass: the listing condition, the `gh` runner, and the seams a test may replace. */
export type RouteOutcomeHostOptions = { listed: boolean; gh: RouteOutcomeGh; readSwitchesOf?: RouteOutcomeSwitchesReader; outside?: typeof outsideTrunkOnHost };
/** The options the host's pass runs with, every seam resolved. */
export type RouteOutcomeHostRun = { listed: boolean; gh: RouteOutcomeGh; readSwitchesOf: RouteOutcomeSwitchesReader; outside: typeof outsideTrunkOnHost };
/** Takes one complete line of a file. */
export type LineTaker = (line: Buffer) => void;
/** Makes the line taker of the open file `fd`. */
export type LineTakerOf = (fd: number) => LineTaker;
/** What a taker of the store's lines reads from and fills: the open file, the last event kept of each id, and the texts a wanted line holds. */
export type StoreLineTakerOptions = { fd: number; last: Map<string, TraceEvent>; needles: Buffer[] };
/** The bytes still to be split into lines, and the taker of each complete line. */
export type TakeLinesOptions = { rest: Buffer; take: LineTaker };
/** The one pass's inputs once the log is read: the owed rows and the reads that settle them. */
export type OwedPass = Pick<RouteOutcomePassInput, "closedRows" | "events" | "record"> & { lines: unknown[]; owedAt: Map<number, number>; now: number; say: RouteOutcomeSay };
/** Writes one diagnostic line. */
export type RouteOutcomeSay = (line: string) => void;
/** Reads the closed rows of a span. */
export type ClosedRowsRead = () => ClosedRow[];
/** A line of the decision log that may be an escalation. */
export type EscalationLogEntry = { use?: unknown; id?: unknown };
/** What the writing of the owed rows needs from the pass. */
export type DueContext = { store: TraceEvent[]; escalated: Set<string>; record: RouteOutcomePassInput["record"]; say: RouteOutcomeSay };
/** The first time an owed row was routed. */
export type RoutedLine = { row: number; at: number };
/** A line of the decision log that may route a row, or record its outcome. */
export type RouteLogEntry = { use?: unknown; id?: unknown; outcome?: unknown; at?: unknown };
/** What writing one row's outcome needs. */
export type OneRowContext = { store: TraceEvent[]; escalated: Set<string>; record: RouteOutcomePassInput["record"] };
/** A Node error that may carry a code. */
export type NodeErrorLike = { code?: string };
/** A closing pull request, by repository and number. */
export type ClosingPullRequest = { repo: string; number: number };

/** The fault-test rig's options: the routed rows, and what GitHub and the store answer. */
export type RigOptions = { routed: readonly number[]; closed?: ClosedRow[]; store?: TraceEvent[]; listed?: boolean; on?: boolean };
/** The two toggles a test may turn off. */
export type RigToggles = Pick<RigOptions, "listed" | "on">;
/** A test's break of one read of the rig. */
export type RigBreak<Rig> = (rig: Rig) => void;
/** The options of the test's pull-request events. */
export type PullEventsOptions = { merged?: boolean; rejections?: number; approvals?: number; closed?: boolean };
/** A decision-log line as the test reads it back. */
export type RouteOutcomeRecord = { id?: string; outcome?: string };
