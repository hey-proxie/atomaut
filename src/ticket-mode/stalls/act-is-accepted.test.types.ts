import type { stoppedBoard } from "../plan-stops/stopped-board.test.support.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** A state a stalled run is in: the fields it holds, and the calls its `act` names, in order. */
export type State = Readonly<{ name: string; over: Readonly<Partial<Entry>>; calls: readonly string[] }>;

export type Board = ReturnType<typeof stoppedBoard>;

/** Whether the board holds or did what a call that was taken leaves. */
export type Holds = (board: Board) => boolean;

/** One tool call an `act` names. */
export type Named = Readonly<{ name: string; arguments_: Record<string, unknown> }>;
