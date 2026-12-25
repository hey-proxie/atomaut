import type { WaitFacts } from "../holds/wait-condition.ts";

/** A comment on the claimed row: its body, when it was written, and who wrote it. */
export type Comment = { body: string; createdAt: string; author: { login: string } };

/** An order the gate gives a claimed holder: its session, the cause it answers, and the release it makes when there is one. */
export type Order = { session: string; causeKey: string; release?: { why: string } };

/** The facts about the rows a wait names, or none when they cannot be read. */
export type Facts = WaitFacts | null;

/** The body a test runs in a temporary directory, which it is given. */
export type DirectoryBody<T> = (directory: string) => T;

/** An order with the minute the tick made it. */
export type TimedOrder = { minute: number; order: Order; };

/** A reading the tick made, with the minute it was made at. */
export type TimedReading = { minute: number; kind: string; waiting?: string; };

/** A reading the recorder was handed, as the tick gave it. */
export type RecordedReading = { reading: { kind: string; waiting?: string; }; };
