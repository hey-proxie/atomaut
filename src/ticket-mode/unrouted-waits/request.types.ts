import type { WaitKind } from "./detect.ts";
import type { FiringWait } from "./detect.types.ts";

/** What a request is built from: the team it is filed in, the kind, the cases and the time. */
export type WaitFacts = Readonly<{ team: string; kind: WaitKind; cases: readonly FiringWait[]; now: number }>;

/** What {@link waitTicketRequest} is given: the cases of a kind that fired, the clock, and the callback told which cases the request names. */
export type WaitTicketOptions = { cases: readonly FiringWait[]; now: () => number; asked: (ids: readonly string[]) => void };
