// @ts-check
/**
 * The checks a plan's `## After-merge checks` sections name, as the board can record them, or why they are refused.
 */
import { afterMergeLines } from "../brief-text/ticket-lines/done-when.ts";
import type { Move } from "../pool-ticket-text/after-merge-move.types.ts";
import { isBoardMoved } from "../pool-ticket-text/after-merge-move/moved-line.ts";
import { lineKey } from "./checks.ts";
import type { PlannedCheck } from "./checks.types.ts";
import { isPlannedRunnerNeeded } from "./checks/runners.ts";
import { doesNameLine } from "./checks/seeding.ts";
import type { PlannedChecksReading, Written } from "./plan-section.types.ts";
import { plannedOf } from "./plan-section/field-rules.ts";
import { AFTER_MERGE_CHECKS_HEADING } from "./plan-section/format.ts";
import { sectionLines, writtenChecks } from "./plan-section/written.ts";
import { workWordIn } from "./work-words.ts";

/**
 * The checks the plans' sections name that the board can record, for a plan attached before the board held it to today's rules: a bullet that is refused is left out and its line runs as an agent's, instead of the whole section being lost.
 * A section whose bullets cannot be told apart names nothing. The sweep reads the section again from the attached plan when it copies a run's lines into checks, so a planned line's record carries what the plan says. PURE.
 * @param plans the texts of the plans attached to the ticket
 */
export function plannedChecksLeniently(plans: readonly string[]): PlannedCheck[] {
  return plans.flatMap((plan) => {
    const written = writtenChecks(sectionLines(plan));
    return typeof written === "string" ? [] : written.flatMap((each) => {
      const planned = plannedOf(each);
      return typeof planned === "string" ? [] : [planned];
    });
  });
}

/**
 * Why the plans' `## After-merge checks` sections are refused against the ticket's `description` as the planner read it and the lines the plan moves to After merge, or null when they are not: a check
 * the board cannot record, a quoted line that is not one of the ticket's After-merge lines (compared by {@link lineKey}: quotes, backticks and white space aside), a moved one, or one the board moved already, or an
 * After-merge line that the section leaves out and whose owner is nobody, a session or the person. Such a line waited on the session or the person. An unattended planner cannot edit the ticket, and a line with no runner would wait on no one, so the plan must give each one a runner. A line the board moved names its `who`, however
 * long, so it needs no bullet, and nor does a ticket line that `moves` names, which the move gives its runner, unless its words suggest work, which {@link workRefusal} holds every line that will run as an agent's to. PURE.
 * @param plans the texts of the plans attached to the ticket
 * @param description the ticket's description, as the planner read it
 * @param moves the lines the board moved to After merge
 */
export function afterMergeChecksRefusal(plans: readonly string[], description: string, moves: readonly Move[]): string | null {
  const read = plannedChecks(plans);
  if ("refusal" in read) return read.refusal;
  const ticketLines = afterMergeLines(description);
  const isKnown = (quoted: string): boolean => moves.some(({ line }) => lineKey(line) === lineKey(quoted)) || ticketLines.some(({ line }) => doesNameLine(quoted, line));
  const stranger = read.checks.find(({ line }) => !isKnown(line));
  if (stranger !== undefined) return `the plan's \`${AFTER_MERGE_CHECKS_HEADING}\` section quotes "${stranger.line}", which is not one of the ticket's After-merge lines`;
  const isMoving = (line: string): boolean => moves.some((move) => lineKey(move.line) === lineKey(line));
  const unlisted = ticketLines.find(({ line, owner }) => isPlannedRunnerNeeded(owner) && !isBoardMoved(line) && !isMoving(line) && read.checks.every((check) => !doesNameLine(check.line, line)));
  if (unlisted !== undefined) return `the ticket's After-merge line "${unlisted.line}" has no runner in the plan: add it to the plan's \`${AFTER_MERGE_CHECKS_HEADING}\` section with its runner (\`board\`, \`agent\`, \`ticket\` or \`person\`)`;
  return workRefusal(read.checks, [...ticketLines.map(({ line }) => line), ...moves.map(({ line }) => line)]);
}

/**
 * The refusal the first line that will run as an agent's earns for words that suggest work, when no `Reads:` says the run only reads. That is a section's `agent` check, by its last bullet, or a line of the ticket or of the moves that
 * the section does not list, whatever name it begins with: that one is also told to be listed. PURE.
 * @param checks the section's checks
 * @param lines the ticket's After-merge lines and the moved ones
 */
function workRefusal(checks: readonly PlannedCheck[], lines: readonly string[]): string | null {
  const listed = checks.filter((check, at) => checks.slice(at + 1).every((later) => lineKey(later.line) !== lineKey(check.line)));
  const unlisted = lines.filter((line) => listed.every((check) => !doesNameLine(check.line, line)));
  const agents = [...listed.filter(({ runner, reads }) => runner === "agent" && reads === undefined), ...unlisted.map((line) => ({ line, evidence: "" }))];
  const suspect = agents.map(({ line, evidence }) => ({ line, word: workWordIn(line, evidence) })).find(({ word }) => word !== null);
  if (suspect === undefined) return null;
  const waysOut = unlisted.includes(suspect.line) ? `list it in the plan's \`${AFTER_MERGE_CHECKS_HEADING}\` section with who does it and how: ${WORK_WAYS_OUT}, or \`Runner: board\` with \`Observe:\` when the board sees it by itself` : `give it ${WORK_WAYS_OUT}`;
  return `the After-merge line "${suspect.line}" would run as a verifier's, which only reads, and says "${suspect.word}": ${waysOut}`;
}

/** The two ways out of the words rule that every refusal by it names. */
const WORK_WAYS_OUT = "`Runner: ticket` with a `Ticket:` title, or, when the run only reads, `Runner: agent` with `Reads:` saying what it reads and why nothing has to change first";

/**
 * The checks the plans' `## After-merge checks` sections name, in order, or why one is not one the board can record. A line named twice is decided by its last bullet. PURE.
 * @param plans the texts of the plans
 */
export function plannedChecks(plans: readonly string[]): PlannedChecksReading {
  const checks: PlannedCheck[] = [];
  for (const plan of plans) {
    const refusal = pushPlanChecks(checks, plan);
    if (refusal !== null) return { refusal };
  }
  return { checks };
}

function pushPlanChecks(checks: PlannedCheck[], plan: string): string | null {
  const read = planRead(plan);
  if ("refusal" in read) return read.refusal;
  checks.push(...read.checks);
  return null;
}

function planRead(plan: string): PlannedChecksReading {
  const written = writtenChecks(sectionLines(plan));
  if (typeof written === "string") return { refusal: `the plan's \`${AFTER_MERGE_CHECKS_HEADING}\` section is not one the board can read: ${written}` };
  const checks: PlannedCheck[] = [];
  for (const each of written) {
    const refusal = pushPlannedCheck(checks, each);
    if (refusal !== null) return { refusal: `the plan's \`${AFTER_MERGE_CHECKS_HEADING}\` section is not one the board can record: ${refusal}` };
  }
  return { checks };
}

function pushPlannedCheck(checks: PlannedCheck[], each: Written): string | null {
  const planned = plannedOf(each);
  if (typeof planned === "string") return planned;
  checks.push(planned);
  return null;
}
