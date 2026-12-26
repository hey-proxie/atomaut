import type { Ran } from "../gh-wrapper/gh-wrapper-run.test.support.types.ts";

/** One call as a test describes it before it is written as a ledger line: who asked, what for, and what it cost. */
export type LedgerLine = { caller: string; command: string; resource: string; cost: string; status?: number; account?: string };

/** The host a wrapper test runs in: its stub, its ledger and the runs of the wrapper and of the stub. */
export type Host = {
  root: string;
  cfg: string;
  ledger: string;
  env: (extra?: Record<string, string>) => Record<string, string>;
  run: (extra: Record<string, string>, ...arguments_: string[]) => Promise<Ran>;
  direct: (extra: Record<string, string>, ...arguments_: string[]) => Promise<Ran>;
  lines: () => string[];
};

/** A test body that runs against one host. */
export type HostScenario = (sandbox: Host) => Promise<void>;

/** How a ledger is filled: how many lines, and the time of each. */
export type LedgerFill = { calls: number; at: (index: number) => string };
