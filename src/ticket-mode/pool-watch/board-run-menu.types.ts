import type { RunPlace } from "../pool/pool-paths.types.ts";

/** A new-ticket or publish run as a look read it: where it is, its status, whether the look was quick, and whether it waits for its person. */
export type BoardRunSeen = Readonly<{ place: RunPlace; seen: string; quick: boolean; waiting: boolean }>;

/** What the board keeps of a run it found on the menu: whether it still owes the carry-on line, and whether it has said the menu cannot be answered. */
export type MenuState = { owesLine: boolean; said: boolean };
