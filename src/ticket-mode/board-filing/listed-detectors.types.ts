import type { FilingMarks } from "./held/marks.types.ts";
import type { FilingLedger } from "./ledger.types.ts";
import type { FilingActionView } from "./route.types.ts";

/** What says which detector items are settled: the person's marks, the filing ledger and the time (ms). */
export type Settled = Readonly<{ marks: FilingMarks; ledger: FilingLedger; now: number }>;

/** The reply of a filing action: the view, and the error the route gave when it refused. */
export type ActionReply = FilingActionView & { error?: string };
