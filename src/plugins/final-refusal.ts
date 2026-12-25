import type { FinalMarker, FinalRefusal } from "./final-refusal.types.ts";

/** Whether `error` says a restart cannot mend it: an `Error` whose `final` is `true`. */
export const isFinalRefusal = (error: unknown): error is FinalRefusal => Error.isError(error) && (error as FinalMarker).final === true;

/** A refusal of core's own that a restart cannot mend, saying `message`. */
export const finalRefusal = (message: string): FinalRefusal => Object.assign(new Error(message), { final: true as const });
