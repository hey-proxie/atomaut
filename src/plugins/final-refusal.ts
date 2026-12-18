/** An error that says a restart of the process cannot mend it: only a change to the host file or the machine can (HEY-180). A plugin imports core's types only (ADR 0001), so the marker is structural, not a class. */
export type FinalRefusal = Error & Readonly<{ final: true }>;

/** Whether `error` says a restart cannot mend it: an `Error` whose `final` is `true`. */
export const isFinalRefusal = (error: unknown): error is FinalRefusal => error instanceof Error && (error as { final?: unknown }).final === true;

/** A refusal of core's own that a restart cannot mend, saying `message`. */
export const finalRefusal = (message: string): FinalRefusal => Object.assign(new Error(message), { final: true as const });
