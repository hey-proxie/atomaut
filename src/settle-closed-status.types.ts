/** A refusal to settle one closed row's Status: the row, the class of the cause, and the reason. */
export type Refusal = { row: number, cause: "project-unreadable" | "other", message: string };

/** What settling one row did: whether its Status is settled, and the refusals when it is not. */
export type SettleOutcome = { settled: boolean, refused: Refusal[] };

/** One item of the board as the board read reports it. */
export type BoardItem = import("./board/board-status-health.types.ts").BoardItem;

/** A closed row that still needs its Status settled: its number and the Status it holds now. */
export type SettleableRow = { number: number, status: string | null };

/** Whether a run's refusals are only degraded, and the ones that still fail it. */
export type UnsettledVerdict = { degraded: boolean; other: Refusal[]; };

/** The result of one Status move: moved, or not moved with the reason and whether the row is off the board. */
export type MoveResult = { moved: true; } | { moved: false; reason: string; notOnBoard: boolean; };

/** Writes one row's Status and says whether it moved. */
export type MoveStatus = (rowNumber: number, status: string) => MoveResult;

/** Reads one row's Status, or null when it is not known. */
export type StatusReader = (rowNumber: number) => string | null;

/** Writes one line of the run's log. */
export type LogLine = (line: string) => void;

/** The callbacks and the log prefix that one row's Status settle is made with. */
export type SettleStatusDependencies = {
  moveStatus: MoveStatus;
  currentStatus?: StatusReader;
  prefix?: string;
  log?: LogLine;
};

/** A Status read that either gave the Status, or failed with its reason. */
export type StatusRead = { status: string | null; } | { failure: string; };

/** Settles one row's Status, given the Status the caller already holds. */
export type SettleRow = (rowNumber: number, heldStatus: string | null) => SettleOutcome;

/** The callbacks that the board-wide settle pass is made with. */
export type SettleBoardDependencies = {
  settle: SettleRow;
  log?: LogLine;
};

/** The rows a settle pass issued a move for, and the refusals of the ones that did not settle. */
export type AttemptedAndUnsettled = { attempted: number[]; unsettled: Refusal[]; };

/** The closed rows of the board split by whether they still hold a live Status or none. */
export type ClosedRowsToSettle = { atLiveStatus: SettleableRow[]; withNoStatus: SettleableRow[]; };

/** What a failed board or floor read means for the run: whether it is degraded, and the line it logs. */
export type ReadRefusal = { degraded: boolean; line: string; };

/** The inputs of the settle of one row's Status, once its current Status is read. */
export type SettleFromStatusInput = { rowNumber: number; status: string | null; moveStatus: MoveStatus; log: LogLine; prefix: string; };

/** The inputs of the move of one row to the resting Status. */
export type MoveToRestingInput = { rowNumber: number; moveStatus: MoveStatus; log: LogLine; prefix: string; };

/** The inputs of the refusal of one row's move, with the reason it was refused. */
export type RefuseMoveInput = { rowNumber: number; reason: string; log: LogLine; prefix: string; };
