/** Types of `second-try.ts`. */
import type { TriageVerdict } from "../../queue-store/triage-runs.types.ts";
import type { Note } from "../triage.types.ts";

export type SecondTryAsk = Readonly<{
  notes: readonly Note[]; verdicts: readonly TriageVerdict[]; retrying: ReadonlySet<string>;
  /** What `settledBy` names, or null when the board can fetch nothing by it. */
  evidence: (settledBy: string) => Promise<string | null>;
}>;

export type Tried = Readonly<{ note?: Note; unfetchable?: TriageVerdict }>;

export type SecondTry = Readonly<{ notes: readonly Note[]; retried: ReadonlySet<string>; unfetchable: readonly TriageVerdict[] }>;
