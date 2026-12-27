import type { RunPlace } from "../pool/pool-paths.types.ts";

/** A new-ticket or publish run as a look read it: where it is, its status, whether the look was quick, whether it waits for its person, and whether it is still running now, which a stop during the pane's read changes. */
export type BoardRunSeen = Readonly<{ place: RunPlace; seen: string; quick: boolean; waiting: boolean; isUnderWay: () => boolean }>;

/** What the board keeps of a run it found on the menu: whether it still owes the carry-on line, and whether it has said the menu cannot be answered or the line was refused. */
export type MenuState = { owesLine: boolean; said: boolean };
