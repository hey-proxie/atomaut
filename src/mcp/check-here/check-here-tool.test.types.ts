/** The types of the tests of `check_here` (HEY-580). Types only. */
import type { HereView } from "./check-here.types.ts";

/** The body of a refusal. */
export type Refused = Readonly<{ error?: unknown }>;

/** A call a fake board was sent, with its body. */
export type Sent = Readonly<{ body?: unknown }>;

/** The part of `check_in`'s detail that tells of the checks run here. */
export type CheckInDetail = Readonly<{ checksHere: readonly HereView[] }>;

/** A trimmed detail of `check_in`, with what it left out. */
export type CheckInTrimmed = CheckInDetail & Readonly<{ changes: readonly unknown[]; omitted: unknown }>;
