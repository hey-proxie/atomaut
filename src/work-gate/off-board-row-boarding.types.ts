import type { TicketPort, TicketState } from "../ticket-port/port.types.ts";
import type { BoardFacts } from "./causes/rows-off-board.ts";

/** The state and the board Status a Status-naming label stands for: the port's state, and the Status the board shows for it. */
export type BoardedState = { state: TicketState; status: string; };

/** The seams of `settleOffBoardRows`: the rows open this tick, the port of each tracker, the environment, the log, the clock and the tracker scope. */
export type OffBoardSeams = { openRows: any[]; portFor: (scope: string) => TicketPort; env?: Record<string, string | undefined>; log?: (line: string) => void; now?: number; scope?: string; };

/** The seams the boarding of the absent facts is made with: which rows are absent, the open rows, the port, the scope, the log and the clock. */
export type BoardingSeams = { absent: Set<number>; rows: ReadonlyMap<number, unknown>; portFor: (scope: string) => TicketPort; scope: string; log: (line: string) => void; now: number; };

/** The facts one boarding pass is made over, with the seams it is made with. */
export type FactsBoarding = BoardingSeams & { facts: BoardFacts[]; };

/** One fact's boarding, with the seams it is made with. */
export type FactBoarding = BoardingSeams & { fact: BoardFacts; };

/** The seams of one fact's boarding once its row names a state: the fact, its row and the boarding's readings. */
export type BoardedRowSeams = { fact: BoardFacts; row: any; named: BoardedState; portFor: (scope: string) => TicketPort; scope: string; log: (line: string) => void; now: number; };

/** The refused write of one fact: the fact, the state it was to be boarded at, the error the port threw and the log. */
export type RefusedBoardingSeams = { fact: BoardFacts; named: BoardedState; err: unknown; log: (line: string) => void; };

/** A row's reference on the project: its tracker, the tracker scope and its number. */
export type BoardRef = { tracker: string; scope: string; id: number; };

/** The seams of the write that boards a row: its reference, the state it is boarded at, and the port the write is made through. */
export type BoardWriteSeams = { ref: BoardRef; named: BoardedState; portFor: (scope: string) => TicketPort; scope: string; };

/** The outcome of the write that boards a row: whether it was refused, and the error when it was. */
export type BoardWriteOutcome = { refused: false; } | { refused: true; err: unknown; };

/** The seams of the record comment of a boarded row: the row, its reference, the Status it was added at, and the port and clock it is written with. */
export type RecordBoardingSeams = { row: any; ref: BoardRef; status: string; portFor: (scope: string) => TicketPort; scope: string; now: number; };
