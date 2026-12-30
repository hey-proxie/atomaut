import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { StoppedBoardOptions } from "./stopped-board.test.support.types.ts";

/** A kind of stop: the run it leaves, the kind of its item (`needs-you` unless named), and the calls the item's `act` names. */
export type Stop = Readonly<{ name: string; board: StoppedBoardOptions; kind?: string; calls: readonly string[] }>;

export type Stopped = Entry;

export type Listed = Readonly<{ items: readonly Readonly<{ key: string; kind: string; act: string }>[] }>;

/** One tool call an `act` names. */
export type Named = Readonly<{ name: string; arguments_: Record<string, unknown> }>;

/** Whether the board holds what a call that was taken leaves. */
export type Holds = (entry: Stopped | undefined) => boolean;
