/** The limits of the read door (HEY-592). Each cut they cause is said in the answer. */
import type { DoorLimits } from "./door.types.ts";

const DAY_MS = 86_400_000;
/** The stores keep 30 days. */
export const MAX_BACK_MS = 30 * DAY_MS;
export const DEFAULT_WINDOW_MS = 3_600_000;
export const DEFAULT_LINES = 100;
export const MAX_LINES = 500;
export const FIELD_CHARS = 1000;
/** A row whose texts hold more together is hidden unread, and no more is judged in one turn of the thread. */
export const JUDGED_CHARS = 65_536;
export const MAX_SERIES = 50;
export const MAX_POINTS = 200;
export const MAX_EXPRESSION_CHARS = 2000;
export const ANSWER_BYTES = 256 * 1024;
export const READS_AT_ONCE = 2;

export const DOOR_LIMITS: DoorLimits = { queryMs: 10_000, readMs: 11_000, waitMs: 3000, storeBytes: 8 * 1024 * 1024 };
