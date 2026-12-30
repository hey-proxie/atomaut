// @ts-check

import { WHO_CHARS } from "../decisions/answer-decision.ts";
import { linesOf, sectionEnd } from "../decisions/ticket-decisions.ts";
import type { Line } from "../decisions/ticket-decisions.types.ts";
import type { Move, MoveAddition, PlannedMoves } from "./after-merge-move.types.ts";
import { AFTER_MERGE, beforeMergeOf, BULLET, bulletsOf, headingAt, partOf,SECTION_LEVEL } from "./after-merge-move/done-when.ts";
import type { MoveReason } from "./after-merge-move/moved-line.ts";
import { isMovedLine,MOVE_REASONS } from "./after-merge-move/moved-line.ts";

/** The plan section the planner names its moves in. */
export const MOVED_HEADING = "## Moved to After merge";

/** What the planner brief says of a line no branch can meet before merge (A11-275), in the single brief and the batch's. */
export const MOVE_RULE = "A Before-merge line of the ticket's Done-when that needs a published release, a person's own machine, or anything else a worker cannot reach cannot be met before merge: no branch can meet it. "
  + `Do not plan a worker to meet it. Move it to After merge: list it in a plan section \`${MOVED_HEADING}\`, one bullet per line, as \`\` - \`<the Before-merge line, quoted exactly>\` — <reason> — <who runs it> \`\`. `
  + "`<reason>` is `release` (it needs a published release), `machine` (it needs a person's own machine) or `unreachable` (it needs something else a worker cannot reach). "
  + `\`<who runs it>\` is one line of at most ${WHO_CHARS} characters, such as \`a verifier run once the release is installed\`: the org verifies its own work, so it never names the person's session. A moved line runs as an \`agent\` check unless your \`## After-merge checks\` section gives it another runner. Quote a line that holds a backtick inside double backticks. `
  + "A Done-when with neither a `### Before merge` nor an `### After merge` part is all Before merge: quote its line, bullet or plain, as it stands. "
  + "The board refuses a plan that quotes a line the ticket does not hold under `### Before merge`. Once the plan is attached, the board moves each line under `### After merge` with who runs it and records the move in the ticket's Decisions, before any worker starts. "
  + "A check a worker can run against its own branch, a test or a command with its cleanup, stays Before merge.";

const MOVED = /^##(?!#)\s+moved\s+to\s+after[\s-]*merge\s*$/i;

/** A move's bullet: the line in a code span of any number of backticks, then the reason and who, apart by a dash. */
const MOVE_BULLET = /^\s*[-*]\s+(`+)\s?(.+?)\s?\1\s*(?:—|–|--)\s*(\S+)\s*(?:—|–|--)\s*(.*?)\s*$/;

/**
 * Whether the ticket's After-merge part holds `line` as the board moves one. A line already moved is not moved again, so a re-plan and a retried attach write nothing twice. PURE.
 *
 * @param lines the ticket's lines
 * @param line the Before-merge line to look for
 */
const isAlreadyMoved = (lines: readonly Line[], line: string): boolean => bulletsOf(lines, partOf(lines, AFTER_MERGE)).some(({ text }) => isMovedLine(text, line));

/**
 * The lines the plan's files move to After merge, checked against the ticket's `description` as the planner read it, or why the plan is refused: a bullet that is not one move, a reason that is not one of
 * {@link MOVE_REASONS}, a missing or over-long `who`, or a line the ticket holds neither under `### Before merge` nor as one the board moved already. The same line named twice is one move. PURE.
 *
 * @param plans the texts of the plan files
 * @param description the ticket's description, as the planner read it
 */
export function plannedMoves(plans: readonly string[], description: string): PlannedMoves {
  const lines = linesOf(description);
  const part = beforeMergeOf(lines);
  const before = bulletsOf(lines, part).map(({ text }) => text);
  const moves: Move[] = [];
  for (const bullet of plans.flatMap(movedBullets)) {
    const refusal = addPlannedMove(bullet, { moves, lines, part, before });
    if (refusal !== null) return { refusal };
  }
  return { moves };
}

function addPlannedMove(bullet: string, { moves, lines, part, before }: MoveAddition): string | null {
  const move = moveOf(bullet);
  if (typeof move === "string") return `the plan's move to After merge is not one the board can write: ${move}`;
  if (!before.includes(move.line) && !isAlreadyMoved(lines, move.line)) {
    return `the plan moves "${move.line}" to After merge, but the ticket holds no such line ${part?.partless === true ? "in its `## Done-when`" : "under its `### Before merge` heading"}`;
  }
  if (moves.every(({ line }) => line !== move.line)) moves.push(move);
  return null;
}

/** Every bullet under a `## Moved to After merge` heading in `plan`, outside a fence. PURE. */
function movedBullets(plan: string): string[] {
  const lines = linesOf(plan);
  const bullets: string[] = [];
  for (let at = headingAt(lines, MOVED); at !== -1; at = headingAt(lines, MOVED, { from: at + 1, to: lines.length })) {
    bullets.push(...lines.slice(at + 1, sectionEnd(lines, at, SECTION_LEVEL)).filter(({ text, fenced }) => !fenced && BULLET.test(text)).map(({ text }) => text));
  }
  return bullets;
}

/**
 * One bullet of the plan's section read as a move, or why it is not one. PURE.
 *
 * @param bullet a bullet of the plan's moved section
 */
function moveOf(bullet: string): Move | string {
  const parts = MOVE_BULLET.exec(bullet);
  if (parts === null) return `its \`${MOVED_HEADING}\` bullet "${bullet.trim()}" is not \`\` - \`<line>\` — <reason> — <who runs it> \`\``;
  const [line, reason, who] = parts.slice(2);
  if (!Object.hasOwn(MOVE_REASONS, reason)) return `it moves "${line.trim()}" for the reason "${reason}", which is not one of ${Object.keys(MOVE_REASONS).map((id) => `\`${id}\``).join(", ")}`;
  if (who === "") return `it moves "${line.trim()}" and names nobody to run it`;
  if (who.length > WHO_CHARS) return `it moves "${line.trim()}" for someone named in more than ${WHO_CHARS} characters`;
  return { line: line.trim(), reason: reason as MoveReason, who };
}
