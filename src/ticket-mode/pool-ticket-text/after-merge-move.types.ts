import type { Line } from "../decisions/ticket-decisions.types.ts";
import type { MoveReason } from "./after-merge-move.ts";

/** One line the planner moves: the Before-merge line as the ticket words it, why it cannot be met before merge, and who runs it after merge. */
export type Move = Readonly<{ line: string; reason: MoveReason; who: string }>;

/** The lines a heading is looked for in: from `from` up to `to`. */
export type Span = Readonly<{ from: number; to: number }>;

/** Where a `### <part>` heading of the ticket's Done-when is (the `## Done-when` heading itself for a Done-when with no parts, `partless`), and the index past its part's last line. A Done-when with no parts is all Before merge, since the rest of the file is the same. */
export type Part = Readonly<{ heading: number; end: number; partless?: true }>;

/** A bullet of a part as its text is read: where it starts and ends in the ticket's lines, and the text the bullet holds. */
export type BulletText = { start: number; end: number; text: string };

/** A bullet of a part as it is read, with the indentation its first line has. */
export type Bullet = BulletText & { indent: number };

/** The state of reading a part's bullets: the ticket's lines, the line being read, the bullets read so far, and whether the part has no parts. */
export type BulletRead = { lines: readonly Line[]; at: number; bullets: Bullet[]; partless: boolean };

/** What the planner's moves of a plan come to: the moves it names, or the refusal of the plan. */
export type PlannedMoves = { moves: Move[] } | { refusal: string };

/** A planned move about to be added: the moves so far, the ticket's lines, its part, and the Before-merge lines it may name. */
export type MoveAddition = { moves: Move[]; lines: readonly Line[]; part: Part | null; before: string[] };

/** The Before-merge part and the After-merge part a move is taken between. */
export type PartPair = Readonly<{ before: Part; after: Part | null }>;
