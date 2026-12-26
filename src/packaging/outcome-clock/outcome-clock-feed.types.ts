import type { OrgHealthOrder } from "../index.types.ts";

/** An open row as the stub `gh` lists it, with its labels. */
export type Row = { number: number; labels: { name: string }[] };

/** The reads the stub `gh` answers the gate with: the open pull requests, the open rows and the claimed rows, or "refused". */
export type GateStubReads = { prs: Record<string, unknown>[]; rows: Row[]; claimed: Record<string, unknown>[] | "refused" };

/** The reads of a gate run whose claimed-rows read is answered. */
export type AnsweredGateReads = GateStubReads & { claimed: Record<string, unknown>[] };

/** The reads one in-process tick is given: the open rows and the claimed rows, or "refused". */
export type TickReads = { rows: Row[]; claimed?: Record<string, unknown>[] | "refused" };

/** What one run of the gate offered for the clock, and what it said on stderr. */
export type GateRun = { clock: OrgHealthOrder[]; stderr: string };
