import type { createClosureMemo } from "../../acceptance-commands/command-classes-and-declarations.ts";

/** The answer a history scan may carry for one test file: whether it charges history, or undefined when it must walk it. */
export type CarriedAnswerLookup = (file: string) => boolean | undefined;

/** The options of a history-population scan: the memo it shares and the answers it may carry instead of walking. */
export type HistoryScanOptions = { memo?: ReturnType<typeof createClosureMemo>; carried?: CarriedAnswerLookup };

/** The live tree's scan state that carries answers over from the base: its directory, entries, memo and touched paths. */
export type LiveTreeCarryOptions = { liveDirectory: string; current: string[]; memo: ReturnType<typeof createClosureMemo>; touched: Set<string> | null };

/** A finished scan of the live tree: its history population and its released memo. */
export type LiveTreeScan = { current: string[]; memo: ReturnType<typeof createClosureMemo> };
