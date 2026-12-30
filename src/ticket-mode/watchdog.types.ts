import type { Pause } from "./host-pressure/host-readings/lone-sample.types.ts";
import type { SampleSeams } from "./host-pressure/sample.types.ts";
import type { HealthFigures } from "./instance-health/health-figures.ts";
import type { WatchdogReason } from "./instance-health/watchdog-record.types.ts";
import type { TicketSettings } from "./settings/index.types.ts";

/** What `/api/health` answered, as far as the watchdog reads it. */
export type HealthAnswer = Readonly<{ boardSnapshotAgeMs: number; figures: HealthFigures | null }>;

/** `refused` is an instance that answered and would not let the watchdog in (a 401 or 403): it is alive, so it is never restarted for it (A11-377). */
export type Probe = Readonly<{ kind: "answered"; health: HealthAnswer }> | Readonly<{ kind: "unanswered"; why: string }> | Readonly<{ kind: "refused"; why: string }>;

/** What the watchdog saw this minute. `activeForMs` is how long the instance's unit has been active, null when it is not running. */
export type Observation = Readonly<{ probe: Probe; probedAt: number; now: number; unansweredSince: number | null; activeForMs: number | null }>;

export type Verdict =
  | Readonly<{ act: "none"; unansweredSince: number | null; note: string }>
  | Readonly<{ act: "restart"; reason: WatchdogReason; detail: string }>;

export type WatchdogDependencies = Readonly<{
  now: () => number;
  /** Asks `/api/health`, waiting at most PROBE_MS; never throws. */
  probe: () => Promise<Probe>;
  /** How long the instance's unit has been active, in ms, or null when it is not running. */
  activeForMs: () => number | null;
  /** Restarts the instance's service. THROWS when the manager refuses. */
  restart: () => void;
  recordPath: string;
  log: (line: string) => void;
  /** How the host is read (HEY-143), for what it says of pressure; absent reads none. */
  seams?: SampleSeams;
  /** Waits between the two readings of the processors (HEY-605); absent, a real wait. */
  pause?: Pause;
}>;

/** What the command reads its settings with and says a refusal to; a test hands in both. */
export type CommandSeams = Readonly<{ readSettings?: () => TicketSettings; err?: (line: string) => void }>;


/** Reads the board's key, and throws when it cannot. */
export type ReadKey = () => string;

/** Writes one line to the watchdog's log. */
export type LineLog = (line: string) => void;

/** Reads the settings the command runs with. */
export type ReadSettings = () => TicketSettings;

/** Runs one watchdog pass, and throws when it cannot. */
export type RunVerdict = () => Promise<Verdict>;

/** The `/api/health` probe's options: the fetch that asks, and the board's key. */
export type ProbeOptions = Readonly<{ fetchImpl?: typeof fetch; key?: string }>;

/** The body `/api/health` answers with, as far as it is read. */
export type HealthBody = { boardSnapshotAgeMs?: unknown; figures?: unknown };

/** The `fill` figure of a health answer, as far as it is read. */
export type FillBody = { sinceLastCompletedMs?: unknown; lastEarlyReturn?: unknown };

/** The figures of a health answer, as far as they are read before they are trusted. */
export type FiguresBody = { uptimeMs?: unknown; fill?: FillBody; runs?: Record<string, unknown> };

/** An error that may carry a `cause` with a code, as a failed fetch does. */
export type ErrorWithCause = { cause?: { code?: string } };

/** A probe that got no answer. */
export type UnansweredProbe = Extract<Probe, { kind: "unanswered" }>;

/** A verdict that leaves the instance alone. */
export type NoneVerdict = Extract<Verdict, { act: "none" }>;

/** A verdict that restarts the instance. */
export type RestartVerdict = Extract<Verdict, { act: "restart" }>;

/** A health answer that carries the figures. */
export type AnsweredHealth = HealthAnswer & { figures: HealthFigures };

/** What an unanswered probe is judged with: the observation, and how long the unit has been active. */
export type UnansweredContext = Pick<Observation, "probedAt" | "now" | "unansweredSince"> & { activeForMs: number };

/** A run of the watchdog, read for the `act` of its verdict. */
export type ActRun = () => Promise<{ act: string }>;

/** The figures a test overrides on the health answer, each one left to its default when absent. */
export type FigureOverrides = Readonly<{ uptimeMs?: number; noFill?: boolean; sinceFill?: number; noStart?: boolean; sinceStart?: number; startable?: number; freeSlots?: number; starting?: number; oldestStarting?: number; early?: string; holding?: string; noStartableFor?: boolean; startableFor?: number; queued?: number }>;

/** The options of a watchdog run over a throwaway record in a test. */
export type WatchdogOverOptions = Readonly<{ activeForMs?: number; notRunning?: boolean; restartFails?: boolean }>;

/** A verdict that carries a note, as a test reads it. */
export type NotedVerdict = { note: string };
