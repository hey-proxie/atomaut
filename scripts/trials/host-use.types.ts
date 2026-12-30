import type { Sample } from "../../src/ticket-mode/host-pressure/sample.types.ts";
import type { BudgetAnswer, Held } from "../../src/ticket-mode/jobserver/index.types.ts";

/** How long to read for, and how far apart the samples are. */
export type Settings = Readonly<{ minutes: number; everyS: number }>;

/** The CPU time a host has been busy and has had in all, and how many cores it has. */
export type CpuTimes = Readonly<{ busy: number; total: number; cores: number }>;

/** What one sample showed. `waiting` is absent when the board did not answer, `held` also when the board is older. */
export type Reading = Readonly<{ at: number; busyCores: number; own: readonly number[]; reserve: number; waiting?: number; held?: Held }>;

/** What the script reads and where it says it. */
export type HostUseSeams = Readonly<{
  out: (line: string) => void;
  sample: () => Promise<Sample>;
  cpu: () => CpuTimes;
  budget: () => Promise<BudgetAnswer>;
  pause: (ms: number) => Promise<void>;
  stopped: AbortSignal;
}>;

/** A watch over the host: each sample with what its scopes used, and the cores busy since it was last asked. */
export type Watch = Readonly<{ sample: () => Promise<Sample>; busyCores: () => number }>;

/** One figure of a reading, undefined when the reading lacks it. */
export type Figure = (reading: Reading) => number | undefined;

/** A row of the table: what it is, and its value. */
export type Row = [string, string];
