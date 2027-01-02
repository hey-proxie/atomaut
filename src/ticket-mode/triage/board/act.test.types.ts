/** Types of the acting's tests. */
import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import type { findingsBoard } from "../../board-filing/into-ticket/findings-board.test.support.ts";
import type { TriageRecord } from "../../queue-store/triage-runs.types.ts";
import type { TriageSettings } from "../../settings/index.types.ts";
import type { verdictOf } from "../triage.test.support.ts";
import type { Faked, Fakes } from "../triage.test.types.ts";
import type { Group } from "../triage.types.ts";
import type { TriageSweepDependencies } from "./sweep.types.ts";

export type Noted = Readonly<{ run: string; title: string; id: string; over: NonNullable<Parameters<typeof verdictOf>[1]>; description?: string }>;

export type ActedOver = Readonly<{ notes: readonly Noted[]; groups?: readonly Group[]; settings?: TriageSettings; fakes?: Fakes; changed?: Partial<TriageSweepDependencies> }>;

export type Board = ReturnType<typeof findingsBoard>;

/** What a run of the sweep moves and leaves behind. */
export type Ticking = Readonly<{ clock: { now: number }; queued: string[]; lines: string[] }>;

export type Marks = Readonly<{ dismissed: Readonly<Record<string, Readonly<{ reason: string }>>> }>;

export type Reopened = [number, Readonly<{ sentence?: string; error?: string }>];

export type Acted = Readonly<{
  board: ReturnType<typeof findingsBoard>; clock: { now: number }; queued: string[]; lines: string[]; asked: Faked["asked"]; dependencies: TriageSweepDependencies; sweep: () => Promise<void>;
  filed: () => Ticket[]; record: () => TriageRecord;
}>;
