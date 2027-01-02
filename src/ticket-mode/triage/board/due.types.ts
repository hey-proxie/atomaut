/**
 * Types of `due.ts`.
 */
import type { HeldEntry, HeldGroup } from "../../board-filing/held/held.types.ts";
import type { TriageRun, TriageVerdict } from "../../queue-store/triage-runs.types.ts";
import type { TriageSettings } from "../../settings/index.types.ts";

/** The groups never judged, those whose verdict is yet to be settled, those with a second try to come, and the ids of the verdicts that no longer stand. */
export type Waiting = Readonly<{ fresh: readonly HeldGroup[]; unsettled: readonly HeldGroup[]; retrying: readonly HeldGroup[]; stale: readonly string[] }>;

export type WaitingAsk = Readonly<{ verdicts: readonly TriageVerdict[]; at: number }>;

export type DueAsk = Readonly<{ waiting: readonly HeldGroup[]; entries: readonly HeldEntry[]; settings: TriageSettings; now: number; lastRun: TriageRun | null; idle: number }>;
