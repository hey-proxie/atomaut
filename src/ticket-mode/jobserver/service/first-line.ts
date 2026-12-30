// @ts-check
/** The one line of an error that the jobserver logs. */
import { messageOf } from "../../../lib/attempt.ts";

/** The first line of what `error` says. PURE. */
export const firstLine = (error: unknown): string => messageOf(error).split("\n", 1)[0];
