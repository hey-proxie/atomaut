/**
 * Types of the sweep's tests.
 */
import type { findingsBoard } from "../../board-filing/into-ticket/findings-board.test.support.ts";
import type { triageRecord } from "../../queue-store/triage-runs.ts";
import type { TriageSettings } from "../../settings/index.types.ts";
import type { Faked, Fakes } from "../triage.test.types.ts";
import type { TriageSweep, TriageSweepDependencies } from "./sweep.types.ts";

export type SweptOver = Readonly<{ settings?: TriageSettings; fakes?: Fakes; changed?: Partial<TriageSweepDependencies>; hasNoDatabase?: boolean }>;

export type Swept = Readonly<{
  board: ReturnType<typeof findingsBoard>; lines: string[]; clock: { now: number }; asked: Faked["asked"]; dependencies: TriageSweepDependencies; sweep: TriageSweep;
  record: () => ReturnType<typeof triageRecord>;
}>;
