import type { SpareInstance } from "../../wake/exit-and-limits.types.ts";

/** The pool router's test settings: the registry entries, the held-row lookup and the warning sink. */
export type PoolRouterOverrides = {
  instances?: Record<string, SpareInstance>;
  lookup?: (label: string) => unknown;
  warn?: (line: string) => void;
  label?: string;
};

/** The cycle line `endFinishedSpares` writes for a spare, as the test reads it back. */
export type FinishedCycleLine = { rows: number[]; clean: boolean; why: string; row: number };

/** The rows each registry entry holds, read back from the registry file. */
export type RowsByInstance = Record<string, { rows: number[] }>;
