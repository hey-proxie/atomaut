import type { readFileSync } from "node:fs";
import type { ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import type { decide as decideDefault } from "../decisions/decision-provider.ts";
import type { DecisionDependencies } from "../decisions/decision-provider.types.ts";
import type { applyDecision } from "../decision-run/apply.ts";
import type { ApplyResult } from "../decision-run/apply.types.ts";
import type { buildBrief } from "../decision-run/brief.ts";
import type { Brief } from "../decision-run/brief.types.ts";
import type { DecisionClass, DecisionOrder } from "../decision-run/registry.types.ts";
import type { DecisionRunDependencies, DecisionRunResult, ExecOptions, ExecResult } from "../decision-run/run.types.ts";
import type { AccountLimit } from "../accounts/account-limit.ts";
import type { ItemRef } from "../ticket-port/port.ts";
import type { TicketPort } from "../ticket-port/port.types.ts";
import type { RowPlan } from "../serve-by-run/row-plans.types.ts";
import type { claudeExec } from "./serve-by-run.ts";

/** The part of an order {@link serveByRun} reads: a {@link DecisionOrder} that always names its seat and its prompt. */
export type ServeOrder = DecisionOrder & Readonly<{ session: string }>;

/**
 * A run that names no id is a fallback, since nothing it wrote could be traced to it.
 */
export type FallbackReason =
  | "seat-mode"
  | "no-class"
  | "no-item"
  | "lease-held"
  | "lease-error"
  | "unreadable"
  | "brief"
  | "no-brief-parts"
  | `run:${string}`
  | "no-run-id"
  | "no-answer"
  | "no-action"
  | `apply:${string}`
  | "run-cap"
  | "error";

/**
 * One line appended to `served-by-run` beside the wake ledger for each order a run serves.
 * The trace builds wake events from a seat's transcript, and a run has none, so a served wake would be absent from the trace and from `manager-spend`'s `servedBy` count without this record.
 */
export type ServedRecord = Readonly<{
  servedBy: "run";
  /** Epoch ms of the serve. */
  at: number;
  session: string;
  cause: string;
  causeKey: string;
  runId: string;
  tier: string;
  /** What the run did to the item: its decision was posted, so the wake WROTE. Told, not inferred. */
  outcome: "wrote";
}>;

/** What serving one order came to: served (with its record), or a fallback to the seat, with the reason. */
export type ServeResult =
  | Readonly<{ outcome: "served"; runId: string; tier: string; record: ServedRecord }>
  | Readonly<{ outcome: "fallback"; reason: FallbackReason }>;

/** The seams one serve reads and writes through: the registry, the ports, the run, the lease directory, and the rest. */
export type ServeByRunDependencies = Readonly<{
  /** The registry (`loadClasses`). A cause it does not hold is served by its seat. */
  classes: ReadonlyMap<string, DecisionClass>;
  /** `seats.json`'s path and diagnostics, as `seatModeOf` takes them, without `known`: the registry above is it. */
  seats: Readonly<{ path: string; read?: typeof readFileSync; diagnostic?: (line: string) => void; warned?: Set<string> }>;
  /** The item the order is about, or `null` when it names none. */
  itemOf: (order: ServeOrder) => ItemRef | null;
  /** The ticket port of the item's scope. */
  port: (ref: ItemRef) => TicketPort;
  /** `runDecision`'s dependency: the injected `exec` and the fixed working directory. */
  run: DecisionRunDependencies;
  /** Where the item leases live (`apply.ts`'s `leaseItem`). */
  stateDir: string;
  /** The role excerpt of the session the order is addressed to; `null` is "could not read", and the order falls back. */
  roleExcerpt: (session: string) => string | null;
  /** The decision-log lines of the project (parsed), for the brief's last-decisions section. Absent is none. */
  loggedLines?: () => readonly unknown[];
  memoryExcerpt?: string;
  /** `decide`, and the deps it is given. Both default to the provider's own. */
  decide?: typeof decideDefault;
  decisionDeps?: DecisionDependencies;
  /** `applyDecision`, injected so a test can name what it is given. */
  apply?: (port: TicketPort, input: Parameters<typeof applyDecision>[1]) => ApplyResult;
  /** The rows the class named in its answer, beyond the served item (which is always named). Absent is the served item alone. */
  namedItems?: (order: ServeOrder, answer: unknown) => readonly ItemRef[];
  /** Told of each served wake, once, after the decision was applied: appends the {@link ServedRecord}. */
  recordServed?: (record: ServedRecord) => void;
  now?: () => number;
  caps?: Readonly<{ maxTurns: number; maxBudgetUsd: number; timeoutMs: number }>;
}>;

/** The options of one tick's serve of the orders by run. */
export type ServeOrdersOptions = Readonly<{
  /** The wake ledger's path: the lease directory, the decision log and `served-by-run` sit beside it. */
  ledgerPath: string;
  /** The project root `.agent-org/seats.json` is read from. */
  projectDir: string;
  /** `gh`, as the tick runs it. */
  gh: (arguments_: string[]) => string;
  /** The repository a tracker key names, or `null` for one the project does not declare. */
  scopeOf: (trackerKey: string) => string | null;
  /** A role brief's text, or `null` when it cannot be read. */
  roleBrief: (session: string) => string | null;
  /** agent-org#1307: the account's pause for this tick. While it holds, no `claude -p` decision run is started, so nothing is served. */
  accountPause?: AccountLimit | null;
  /** Everything below is for a test: the production default is what the tick uses. */
  classesDir?: string;
  port?: (ref: ItemRef) => TicketPort;
  exec?: typeof claudeExec;
  decide?: typeof decideDefault;
  /** The provider's deps: the host declaration, the switches and the log. A run's tier is asked through `decide("model-routing", ...)`, so its switch is that use's. */
  decisionDeps: DecisionDependencies;
  apply?: ServeByRunDependencies["apply"];
  now?: () => number;
  diagnostic?: (line: string) => void;
  maxRuns?: number;
}>;

/** Says one line of diagnosis. */
export type Say = (line: string) => void;
/** Where `seats.json` is, and where its diagnostics go. */
export type Seats = Readonly<{ path: string; diagnostic: Say }>;
/** The inputs of serving one order that has its class, its item and its seams. */
export type LeasedInput = Readonly<{ order: ServeOrder; cls: DecisionClass; ref: ItemRef; deps: ServeByRunDependencies }>;
/** What a run decided: its id, its answer, the row plans it asks for, and the tier it ran at. */
export type Decided = Readonly<{ runId: string; answer: string; plans: RowPlan[]; tier: string }>;
/** A serve that ended before its decision: the result it came to. */
export type ServedOutcome = Readonly<{ served: ServeResult }>;
/** The port and the instant a run's brief is read at, with the brief itself, once it is built. */
export type PreparedRun = Readonly<{ port: TicketPort; sinceAt: string; brief: Brief }>;
/** The inputs of deciding the order with its brief and port. */
export type DecideInput = LeasedInput & Readonly<{ port: TicketPort; brief: Brief }>;
/** The inputs of turning a finished run into row plans. */
export type PlansInput = LeasedInput & Readonly<{ ran: Extract<DecisionRunResult, { ok: true }>; tier: string }>;
/** The inputs of applying each row plan of a decided run. */
export type ApplyPlansInput = LeasedInput & Readonly<{ sinceAt: string; decided: Decided }>;
/** The inputs of recording a served order once its decision is written. */
export type FinishInput = LeasedInput & Readonly<{ decided: Decided }>;
/** The inputs of building a run's brief for one order. */
export type BriefBound = Readonly<{ order: ServeOrder; cls: DecisionClass; ref: ItemRef; port: TicketPort; deps: ServeByRunDependencies; role: string; item: NonNullable<ReturnType<TicketPort["readItem"]>>; sinceAt: string; }>;
/** A brief that was built, or the served outcome it came to. */
export type BuiltBrief = { brief: ReturnType<typeof buildBrief> } | ServedOutcome;
/** The inputs of the run's lease on an item. */
export type LeaseInput = Readonly<{ stateDir: string; ref: ItemRef; leaseId: string; now: () => number }>;
/** A run's lease input, with the id the lease was taken under. */
export type LeasedWithIdInput = LeasedInput & Readonly<{ leaseId: string }>;
/** The seams of one order's serve in the tick: the registry, the run's dependencies, the cap, the diagnostics and the record of what was served. */
export type ServeInOrderInput = Readonly<{ wanted: readonly ServeOrder[]; deps: ServeByRunDependencies; cap: number; say: Say; served: Map<string, ServedRecord> }>;
/** The inputs of serving one order in the tick. */
export type ServeOneInput = Readonly<{ order: ServeOrder; deps: ServeByRunDependencies; say: Say; served: Map<string, ServedRecord> }>;
/** Turns a tracker's ref into its ticket port. */
export type PortOf = (ref: ItemRef) => TicketPort;
/** Gives the role excerpt of a session, or `null` when it cannot be read. */
export type RoleExcerptOf = (session: string) => string | null;
/** Reads the decision-log lines of the project. */
export type LoggedLinesOf = () => readonly unknown[];
/** Appends one served record to the record file. */
export type RecordServed = (record: ServedRecord) => void;
/** Maps a tracker key to its repository, or `null` for one the project does not declare. */
export type ScopeOf = (trackerKey: string) => string | null;
/** The inputs of watching a `claude` child process: its handles and the run's options and settlers. */
export type WatchChildInput = Readonly<{ child: ChildProcessByStdio<Writable, Readable, null>; options: ExecOptions; resolve: (result: ExecResult) => void; reject: (error: unknown) => void }>;
/** The output of a `claude` child as it runs: what it has said, whether it timed out, and how to stop the timer. */
export type OutputWatch = { text: () => string; timedOut: () => boolean; clear: () => void };