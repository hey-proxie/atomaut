import type { OwnJournal } from "../../monitoring/own-journal/reader.types.ts";
import type { AnswerBody } from "../../monitoring/read-door/door.test.types.ts";

/** What a test's board is told of its store. */
export type Board = Readonly<{ monitoringLogs?: string; monitoringMetrics?: string }>;

/** What the route answered: its status and its body. */
export type Answered = { status: number; body: AnswerBody };

/** A board that reads the stores itself, and one that reads them through the door. */
export type Boards = Readonly<{ direct: Board; door: Board }>;

/** What an errors ask of a test names beside the address: its parameters, and the journal of the board. */
export type ErrorsAsked = Readonly<{ parameters?: Record<string, string>; own?: OwnJournal }>;
