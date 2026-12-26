import type { StallMemory } from "../../claim-stall/stall-memory.test.support.ts";

/** A comment on a claimed row: its body, when it was written, and who wrote it. */
export type Comment = { body: string; createdAt: string; author: { login: string } };

/** A holder of a claimed row as the stall tick reads it: its row, its session, its comments and its status. */
export type Holder = { row: number; session: string; comments: Comment[]; status: string };

/** An order a tick gives: the session it is for, the cause key of the nudge or release, and the release it makes, when it makes one. */
export type Order = { session: string; causeKey: string; release?: { why: string } };

/** What one tick runs over: the holders of the claimed rows, the state directory it writes, and the nudge memory that survives between ticks. */
export type TickOptions = { holders: Holder[]; stateDir: string; memory: StallMemory };

/** The body a test gives a temporary directory, which the directory is removed after. */
export type WithDirectory<T> = (directory: string) => T;
