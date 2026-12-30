import type { SmokeKind, SmokeRaw, Tool, Versions } from "../agent-tool-update/index.types.ts";
import type { DialogOf, SmokeResult } from "../agent-tool-update/smoke-verdict.types.ts";
import type { FailureEvent, RecordResult } from "../failures/failure-ledger.types.ts";

/** The seams a run reads and moves through: the versions, the targets, the seat listing, the daemon's loop, the moves, the smoke starts, the clock and the ledger. */
export type Dependencies = {
  /** The three installed versions. Throws, naming the tool, when one cannot be read. */
  installed: () => Versions;
  /** One target per tool; a tool absent from the answer has no target and is named. */
  targets: () => Partial<Record<Tool, string>>;
  /** Every seat mid-turn, or `null` when the listing could not be read (which HOLDS the move: unknown is not idle). */
  working: () => string[] | null;
  /** What switching the daemon's own update loop off would do, as words, without doing it. Throws when it cannot read. */
  pinDaemonReading: () => string;
  /**
   * Switch the daemon's own update loop off, so no second program moves a version. Returns what it did, as words. Throws when it cannot.
   */
  pinDaemon: () => string;
  move: (tool: Tool, to: string, from: string) => void;
  revert: (tool: Tool, to: string) => void;
  smoke: (kind: SmokeKind) => SmokeRaw;
  /** The dialog a screen shows, or `null`. */
  dialogOf: DialogOf;
  record: (events: FailureEvent[]) => RecordResult;
  now: () => number;
  sleep: (ms: number) => void;
};

/** The flags a run was given. */
export type Options = { check?: boolean, session?: string, letFinish?: string[], waitMs?: number, pollMs?: number };

/** How a run ended. */
export type Outcome = "at-target" | "check" | "kept" | "unproven" | "reverted" | "revert-failed" | "move-failed" | "busy" | "not-read";

/** What a run printed and how it exits, with the smoke starts it judged. */
export type Result = { outcome: Outcome, line: string, exitCode: number, smokes: SmokeResult[] };

/** What a run moves: each tool's version now (`before`), the version it should read (`target`), and the tools that differ (`toMove`). */
export type Plan = { toMove: readonly Tool[], before: Versions, target: Versions };

/** The installed versions, or why they could not be read. */
export type InstalledReading = { ok: true, versions: Versions } | { ok: false, why: string };

/** What a run's move phase is given. */
export type MovePhaseBound = Readonly<{ dependencies: Dependencies; plan: Plan; session?: string; letFinish: string[]; waitMs: number; pollMs: number; pinned: string; }>;

/** What a kept move's verdict is given. */
export type KeptBound = Readonly<{ plan: Plan; smokes: SmokeResult[]; smokeText: string; pinned: string; }>;

/** What a reverted move's verdict is given. */
export type RevertBound = Readonly<{ dependencies: Dependencies; plan: Plan; smokes: SmokeResult[]; smokeText: string; moveError: string | null; touched: Tool[]; bad: SmokeResult[]; }>;

/** The arguments of the test host: the versions it starts at and moves to, the seats mid-turn, the screens, the misbehaviours and the clock. */
export type HostGiven = {
  start?: Versions, target?: Partial<Record<Tool, string>>, working?: (string[] | null)[], screens?: Partial<Record<SmokeKind, SmokeRaw>>,
  moveBehaviour?: Partial<Record<Tool, "throws" | "no-effect">>, revertBehaviour?: Partial<Record<Tool, "throws" | "no-effect">>,
  ledger?: string, clock?: number,
};

/** What the test host recorded: each move, revert and smoke, each ledger write, and each sleep. */
export type HostLog = { moves: string[], reverts: string[], smokes: SmokeKind[], recorded: FailureEvent[][], sleeps: number[] };
