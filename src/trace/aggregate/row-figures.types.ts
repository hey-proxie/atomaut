import type { TraceEvent } from "../store.ts";
import type { Tally } from "./index.types.ts";

/** What the turns of one row, or of one cut of rows, read through tools: held, not held, not derivable, and the tokens by tool. */
export type ToolReadSum = { notHeld: number; notDerivable: number; unmeasured: number; heldTurns: number; heldTokens: number; total: number; mixed: number; byTool: Record<"Read" | "Grep" | "Glob", number>; };

/** The lookups a cut of rows reads: the turns of each row, and the first-turn window of each transcript. */
export type CutLookups = { turnsOfRow: Map<number, TraceEvent[]>; firstWindows: Map<string, number>; };

/** The lookups a row's figures read: its tally of turns, and the first claim time of each row. */
export type RowLookups = { byRow: Map<number, Tally>; claims: Map<number, number>; };
