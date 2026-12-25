import type { VerifyReading } from "../../specs/verify-stamp.types.ts";

/** One After-merge line of the ticket, and who runs it, in the words the part prints. */
export type AfterMergeRun = Readonly<{ line: string; who: string }>;

/** A line with its place in the ticket's After-merge list, and as it is quoted. */
export type NumberedRun = AfterMergeRun & MissingLine;

/** A line's place in the ticket's After-merge list, and the words it is quoted with. */
export type MissingLine = Readonly<{ number: number; quoted: string }>;

/** A range of lines of a body: from the first line through the line before `to`. */
export type LineRange = Readonly<{ from: number; to: number }>;

/** The result of a body check: the body to send, or the refusal to say instead. */
export type BodyOrRefusal = { body: string } | { refusal: string };

/** A body without its `After-merge-how:` lines, and the words each gave, by the line's number. */
export type TakenHows = { rest: string; hows: ReadonlyMap<number, string> };

/** The words an `After-merge-how:` line gives, the line's number, and the lines it takes. */
export type GivenHow = { number: number; how: string; indexes: number[] };

/** Whether a text quotes one of the ticket's lines. */
export type TicketLineTest = (text: string) => boolean;

/** An item of an After-merge section: the lines it takes, its text, and the words after its `**How:**`. */
export type PartItem = { indexes: number[]; text: string; how: string | undefined };

/** What the body is read against: the words given for each line, and whether a text quotes a line. */
export type UnnamedRead = { hows: ReadonlyMap<number, string>; quotes: (text: string, line: NumberedRun) => boolean };

/** A line of the ticket that the part quotes, with the part's text for it. */
export type UnquotedLine = { line: string; part: string };

/** The seams a test of the part opens the command with: its mode, and the stamp check it verifies with. */
export type OpenSeams = { mode?: string; verifyStamp?: ((body: string) => VerifyReading) | undefined };
