import type { LedgerEntry } from "../../gh-ledger/index.types.ts";
import type { AllowanceAccount, AllowanceReading } from "../../plugins/contracts/allowances.types.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { Sample } from "../failure-alerts/remote-write.types.ts";

/** A reading that stands, and since when (ms). */
export type Known = AllowanceReading & Readonly<{ since: number }>;

/** What a board last read of each allowance, and when it looked. */
export type Looked = { at: number; known: Map<string, Known> };

/** One send of the figures. */
export type Sending = Readonly<{ context: Board; known: readonly Known[]; seams: AllowanceSeams; metrics: string }>;

/** An allowance that was read. */
export type ReadKnown = Extract<Known, { left: number }>;

/** What tells the points of one account's callers apart. */
export type PointLabels = Readonly<{ host: string; account: string }>;

/** What a test does in a directory of its own. */
export type Work<T> = (directory: string) => Promise<T>;

/** The points a test says are left. */
export type Points = () => number;

/** What the sweep needs of the board. */
export type Board = Readonly<{
  codeHost: Pick<CodeHost, "readAllowances">;
  settings: Readonly<{ stateDir: string; monitoring: Readonly<{ metrics: string | null }> | null }>;
  now: () => number;
}>;

/** What the sweep runs through, where a test stands in for it. */
export type AllowanceSeams = Readonly<{
  accounts: () => Promise<readonly AllowanceAccount[]>;
  ledgers: () => Promise<LedgerEntry[]>;
  send: (metrics: string, samples: readonly Sample[], at: number) => Promise<void>;
  say: (line: string) => void;
}>;
