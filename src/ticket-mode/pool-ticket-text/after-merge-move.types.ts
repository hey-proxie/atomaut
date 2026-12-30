import type { Line } from "../decisions/ticket-decisions.types.ts";
import type { MoveReason } from "./after-merge-move/moved-line.ts";

/** One line the planner moves: the Before-merge line as the ticket words it, why it cannot be met before merge, and who runs it after merge. */
export type Move = Readonly<{ line: string; reason: MoveReason; who: string }>;

/** Where a `### <part>` heading of the ticket's Done-when is (the `## Done-when` heading itself for a Done-when with no parts, `partless`), and the index past its part's last line. A Done-when with no parts is all Before merge, since the rest of the file is the same. */
export type Part = Readonly<{ heading: number; end: number; partless?: true }>;

/** What the planner's moves of a plan come to: the moves it names, or the refusal of the plan. */
export type PlannedMoves = { moves: Move[] } | { refusal: string };

/** A planned move about to be added: the moves so far, the ticket's lines, its part, and the Before-merge lines it may name. */
export type MoveAddition = { moves: Move[]; lines: readonly Line[]; part: Part | null; before: string[] };
