import type { Waiter } from "../desk.types.ts";
import type { Look } from "../index.types.ts";

/** A look at an ask that still waits: why the host cannot give it its lease now, or null, whether it is short of memory, and the memory it would be given. */
export type WaitLook = Readonly<{ waiter: Waiter; shortage: () => string | null; isShort: () => boolean; neededBytes: () => number; look: () => Look }>;

/** What the log of memory waits reads and writes. */
export type WaitLogSeams = Readonly<{ now: () => number; log: (line: string) => void }>;

/** How a wait ended. */
export type WaitEnding = "granted" | "given up" | "over with its lease";
