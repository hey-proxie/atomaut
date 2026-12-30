import type { SampleSeams } from "../sample.types.ts";

/** What of the made-up host a test states. `processors` are the texts of `/proc/stat` in the order they are read, the last one again after that, and a null one is refused. */
export type LoneHost = Readonly<{
  totalBytes?: number;
  availableBytes?: number;
  swapTotalBytes?: number;
  swapFreeBytes?: number;
  memorySome?: number;
  cpuSome?: number;
  load?: number;
  processors?: readonly (string | null)[];
  /** The one run on the host; `isPinned` says its one runnable process is allowed 4 of the 16 cores. */
  run?: Readonly<{ unit: string; bytes: number; isPinned?: boolean }>;
}>;

/** A made-up host's seams, and how often `/proc/stat` was read through them. */
export type MadeHost = { seams: SampleSeams; statReads: () => number };

/** A confined host, of which `fresh` gives seams that have read nothing yet. */
export type ConfinedHost = { fresh: () => SampleSeams };
