/** Types of `run-found.ts`. */
import type { HeldGroup } from "../../board-filing/held/held.types.ts";
import type { TriageVerdict } from "../../queue-store/triage-runs.types.ts";
import type { Note, TriageResult } from "../triage.types.ts";
import type { Unreadable } from "./held-notes.types.ts";

export type Kept = Readonly<{
  at: number; groups: readonly HeldGroup[]; notes: readonly Note[]; unreadable: readonly Unreadable[]; retried: ReadonlySet<string>; earlier: readonly TriageVerdict[]; result: TriageResult;
}>;
