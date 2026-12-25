// @ts-check
/**
 * No refusal is handed to the person's session.
 */
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterMergeLines } from "../brief-text/done-when.ts";
import type { Move } from "./after-merge-move.ts";
import { AFTER_MERGE_CHECKS_FORMAT, AFTER_MERGE_CHECKS_HEADING } from "../after-merge/plan-section.ts";
import { OUTCOME_FILE } from "../worker-files/worker-files.ts";
import { markOutcomeStale } from "../pool-settle/pool-outcome.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, runMembers, runPlace, isSameRun, updateEach } from "../pool/pool-state.ts";
import { notSeenWorking } from "../pool-settle/pool-outcome-send-back.ts";
import { sendToAgentAsync } from "../pool-resume/pool-resume.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";

/**
 * How many times a refused plan goes back to the planner before the next refusal ends the run. The `## After-merge checks` section counts its own rounds against the same number, and its last round asks the planner to
 * convert the refused checks to `agent` checks.
 */
export const MAX_SEND_BACKS = 2;

/** The file in a run's folder that holds how many refusals the board has handled for the run, and what they were. `pool-prepare` removes it at the start of a run. */
export const SENT_BACK_FILE = "after-merge-sent-back.json";

/** The most of a refusal the one-line prompt carries. */
const PROMPT_REFUSAL_CHARS = 500;

/**
 * What the planner does on the last send-back of an `## After-merge checks` section: rewrite the refused checks as `agent` checks, as the one-time migration rewrites a `person` check naming no item of the
 * escalation list. A section the planner has not got right after one send-back is no decision for a person: the org verifies its own work, and an `agent` check needs only one `Evidence:` line. It is one line, so the one-line prompt carries it too.
 */
export const CONVERT_TO_AGENT = `Convert the refused checks of the ${AFTER_MERGE_CHECKS_HEADING} section to agent checks: rewrite each check the board's words name (when they name no line, every check whose runner is not agent) `
  + "as `- Runner: agent` with one `- Evidence:` line of at most 200 characters, and remove its `- Escalation:`, `- Observe:` and `- Pass:` lines; keep `- Window:` only for a check that waits a delay after release. "
  + "Leave as it is a `person` check that names an item of the escalation list. This is the last send-back: a further refusal ends the run.";

/** For a refusal of the `## After-merge checks` section: the After-merge lines the planner was briefed with, and the lines its plan moves there. */
type AfterMergeRefusal = Readonly<{ lines: readonly string[]; moved: readonly string[] }>;

/** One ticket's refusal: its key, the board's words and, for a refusal of the `## After-merge checks` section, what the planner needs to fix it. */
export type FormatRefusal = Readonly<{ key: string; refusal: string; afterMerge?: AfterMergeRefusal }>;

/** What {@link SENT_BACK_FILE} holds: how many rounds the board handled, how many of them refused an `## After-merge checks` section, and what each refusal was. */
type SentBack = Readonly<{ count: number; afterMerge: number; refusals: readonly string[] }>;

/**
 * A refusal of ticket `entry`'s plan. For a refusal of its `## After-merge checks` section (`moves`, the lines the plan moves), with the After-merge lines its planner was briefed with (`briefedAgainst`, else the
 * ticket's own text) and the lines the plan moves. PURE.
 * @param entry the ticket's entry
 * @param refusal the board's words
 * @param moves the lines the plan moves to After merge, for that section
 */
export function formatRefusalOf(entry: Entry, refusal: string, moves?: readonly Move[]): FormatRefusal {
  const key = entry.ticket.key;
  if (moves === undefined) return { key, refusal };
  const description = entry.briefedAgainst?.description ?? entry.ticket.description;
  return { key, refusal, afterMerge: { lines: afterMergeLines(description).map(({ line }) => line), moved: moves.map(({ line }) => line) } };
}

/**
 * Whether a refusal of the run is one of its `## After-merge checks` section. PURE.
 * @param refusals the refusals of the run
 */
export const ofAfterMerge = (refusals: readonly FormatRefusal[]): boolean => refusals.some(({ afterMerge }) => afterMerge !== undefined);

/**
 * The file's body: each refusal word for word, then the After-merge checks format when one of them is about that section, then what to do next. PURE.
 * @param refusals the refusals, each under its ticket
 * @param next what the planner is told to do next
 */
const fileBody = (refusals: readonly FormatRefusal[], next: string): string =>
  [...refusals.flatMap(sectionFor), ...(ofAfterMerge(refusals) ? [AFTER_MERGE_CHECKS_FORMAT, ""] : []), next, ""].join("\n");

/**
 * One ticket's part of the file the planner reads: the board's words and, for an After-merge refusal, the lines it was briefed with and the lines its plan moves. PURE.
 * @param given the refusal of one ticket
 * @param given.key the ticket's key
 * @param given.refusal the board's words
 * @param given.afterMerge what the planner needs to fix an After-merge refusal, when it is one
 */
function sectionFor({ key, refusal, afterMerge }: FormatRefusal): string[] {
  const list = (items: readonly string[]): string[] => (items.length === 0 ? ["- none"] : items.map((item) => `- ${item}`));
  const words = [`## ${key}`, "", `The board's words: ${refusal}`, ""];
  if (afterMerge === undefined) return words;
  return [...words, "The ticket's After-merge lines, as you were briefed with them:", "", ...list(afterMerge.lines), "", `The lines your plan moves to After merge (its \`## Moved to After merge\`):`, "", ...list(afterMerge.moved), ""];
}

/**
 * What the planner of `round` is asked first, in the file and the prompt alike: {@link CONVERT_TO_AGENT} on a conversion round, else nothing. PURE.
 * @param round the send-back the planner is asked about
 * @param round.convert whether it is the section's last round, which asks for the conversion
 */
const conversionOf = ({ convert }: Round): string => (convert ? `${CONVERT_TO_AGENT} ` : "");

/**
 * The file written beside the run's brief for the planner `round` sends back to: each refusal word for word, then the format, then what to do. PURE.
 * @param round the round the file is for
 */
const sendBackText = (round: Round): string =>
  [`# The board refused your plan (send-back ${round.shown} of ${MAX_SEND_BACKS}${round.convert ? ": convert the refused checks to agent checks" : ""})`, "",
    fileBody(round.refusals, `${conversionOf(round)}Fix what the board names in your plan files, then write \`{"kind":"planned"}\` again as the last thing you do.`)].join("\n");

/**
 * Each refusal under its ticket's key, so a batch's planner knows which plan it is about. PURE.
 * @param refusals the refusals, each under its ticket's key
 */
const namedRefusals = (refusals: readonly FormatRefusal[]): string => refusals.map(({ key, refusal }) => `${key}: ${refusal}`).join("; ");

/**
 * The one-line prompt for the planner `round` sends back to: the board prompts are one line, because a new line typed into a pane would submit it early. PURE.
 * @param round the round the prompt is for
 */
const promptFor = (round: Round): string =>
  `The board refused your plan (send-back ${round.shown} of ${MAX_SEND_BACKS}): ${oneLine(namedRefusals(round.refusals), PROMPT_REFUSAL_CHARS)}. ${conversionOf(round)}`
    + `Read ${round.file}${ofAfterMerge(round.refusals) ? " for the exact format" : ""}, fix what it names in your plan files, and write {"kind":"planned"} again as the last thing you do.`;

/**
 * The text cut to `chars` characters, with an ellipsis when it was longer, and on one line. PURE.
 * @param text the text to flatten
 * @param chars the most characters it may have
 */
function oneLine(text: string, chars: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= chars ? flat : `${flat.slice(0, Math.max(0, chars - 1)).trimEnd()}…`;
}

/**
 * What one refusal round is about: the run, where its files are, the round's number among all of the run's (`roundNumber`) and the number it is shown with (`shown`: among the After-merge checks rounds, for one that
 * refuses that section), the file written for it, the count file as it was, and whether it is that section's last round, which asks for the conversion to `agent` checks (`convert`).
 */
type Round = Readonly<{ entry: Entry; place: RunPlace; roundNumber: number; shown: number; file: string; refusals: readonly FormatRefusal[]; before: SentBack; convert: boolean }>;

/**
 * The run's name for the board's log.
 * @param round the send-back, named by its run in the board's log
 * @param round.entry the run's entry
 */
const whoOf = ({ entry }: Round): string => entry.batch ?? entry.ticket.key;

/**
 * The refusals of `refusals` the board sends back to the planner of the run `entry` instead of ending it on them: every one while the run has had fewer than {@link MAX_SEND_BACKS} send-backs, and after that only
 * those of the `## After-merge checks` section while that section has had fewer than its own {@link MAX_SEND_BACKS}. Once that section has had its last round, the conversion to `agent` checks
 * none goes back. Empty when the caller ends the run, as it does for any refusal past the cap, since a plan refused that often shows a defect in the planner or the check.
 * @param ctx the pool's context
 * @param entry the run's entry
 * @param refusals the refusals of the plan
 */
export function toSendBack(ctx: PoolContext, entry: Entry, refusals: readonly FormatRefusal[]): FormatRefusal[] {
  const { count, afterMerge: sectionRounds } = sentBefore(runPlace(ctx, entry).dir);
  if (sectionRounds >= MAX_SEND_BACKS) return [];
  return count < MAX_SEND_BACKS ? [...refusals] : refusals.filter(({ afterMerge }) => afterMerge !== undefined);
}

/**
 * Whether the run `entry` has had fewer than {@link MAX_SEND_BACKS} send-backs. Every round counts here, an After-merge checks one too: the cap bounds how often one plan is sent back, whatever for.
 * @param ctx the pool's context
 * @param entry the run's entry
 */
export const sendBacksLeft = (ctx: PoolContext, entry: Entry): boolean => sentBefore(runPlace(ctx, entry).dir).count < MAX_SEND_BACKS;

/**
 * How many refusals the board has handled for the run whose folder is `dir`: 0 when none, or when the file cannot be read. A file that counted only After-merge checks rounds, so its `count` is
 * read as theirs too.
 * @param dir the run's folder
 */
function sentBefore(dir: string): SentBack {
  const path = join(dir, SENT_BACK_FILE);
  try {
    const held = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Partial<SentBack>) : {};
    return sentBackOf(held);
  } catch {
    return { count: 0, afterMerge: 0, refusals: [] };
  }
}

function sentBackOf(held: Partial<SentBack>): SentBack {
  const count = typeof held.count === "number" ? held.count : 0;
  return { count, afterMerge: typeof held.afterMerge === "number" ? held.afterMerge : count, refusals: Array.isArray(held.refusals) ? held.refusals.map(String) : [] };
}

/**
 * The reason a run ends on with a refusal past {@link MAX_SEND_BACKS}: the board's words, and that it was sent back that often. PURE.
 * @param refusal the board's words
 */
export const pastSendBacks = (refusal: string): string => `${refusal} (the plan was sent back to its planner ${MAX_SEND_BACKS} times already)`;

/**
 * Send the refusals {@link toSendBack} gave for the plans a planning run (one ticket, or a batch's members all together) wrote back to the planner's own pane ({@link sendToPlanner}), instead of ending the run on
 * them. The `## After-merge checks` section's rounds are counted apart, so other refusals before it never cost it its own send-backs, and its last round asks the planner to convert the refused checks to `agent`
 * checks. A refusal is a mechanical fix the planner can make itself, so the board prompts its pane rather than ending the run. Returns herdr's refusal when the planner could not be prompted, else null.
 * @param ctx the pool's context
 * @param entry the run's entry
 * @param refusals the refusals of the plan
 */
export async function sendBack(ctx: PoolContext, entry: Entry, refusals: readonly FormatRefusal[]): Promise<string | null> {
  const place = runPlace(ctx, entry);
  const before = sentBefore(place.dir);
  const roundNumber = before.count + 1;
  const afterMerge = ofAfterMerge(refusals);
  const shown = afterMerge ? before.afterMerge + 1 : roundNumber;
  return sendToPlanner(ctx, { entry, place, roundNumber, shown, file: join(place.dir, `plan-refused-${roundNumber}.md`), refusals, before, convert: afterMerge && shown === MAX_SEND_BACKS });
}

/**
 * Prompt the planner's own pane with the round's refusals and the file that holds the format. The run stays running. The prompt is asked over `herdrCall`, so the board's loop goes on while herdr answers;
 * no pass settles the same `planned` meanwhile, because the caller holds the run in `ctx.attaching` until this returns. A run stopped or started again while herdr answered is left as it is: its count and outcome are the
 * new run's.
 * @param ctx the pool's context
 * @param round the round to send back
 */
async function sendToPlanner(ctx: PoolContext, round: Round): Promise<string | null> {
  writeFileSync(round.file, sendBackText(round));
  const refused = await sendToAgentAsync(ctx, round.place, promptFor(round));
  if (refused !== null) return logUnsentRound(round, refused);
  if (!isSameRun(ctx, round.entry)) return logStoppedRound(round);
  closeRound(ctx, round);
  log(`${whoOf(round)}'s plan: the board refused it (${namedRefusals(round.refusals)}), sent back to its planner (${round.shown} of ${MAX_SEND_BACKS})`);
  return null;
}

function logUnsentRound(round: Round, refused: string): string {
  log(`${whoOf(round)}'s plan could not be sent back to its planner: ${refused}`);
  return refused;
}

function logStoppedRound(round: Round): null {
  log(`${whoOf(round)}'s plan was sent back to its planner, but the run was stopped meanwhile, so the send is not counted`);
  return null;
}

/**
 * Count the round and mark the run's `planned` outcome stale, so the board and the stop hook settle that file no more: the planner's next write is its answer. Done only once the planner has been told, so a
 * prompt herdr refused is offered again by the next pass, which settles the same `planned`. The planner is not yet seen working on the refusal, so its idle pane with no new outcome is not read as a run that stopped.
 * @param ctx the pool's context
 * @param round the round that was sent back
 */
function closeRound(ctx: PoolContext, round: Round): void {
  const { place, roundNumber, refusals, before } = round;
  const held: SentBack = { count: roundNumber, afterMerge: before.afterMerge + (ofAfterMerge(refusals) ? 1 : 0), refusals: [...before.refusals, ...refusals.map(({ key, refusal }) => `${key}: ${refusal}`)] };
  writeFileSync(join(place.dir, SENT_BACK_FILE), `${JSON.stringify(held)}\n`);
  const written = join(place.dir, OUTCOME_FILE);
  markOutcomeStale(place.dir, existsSync(written) ? statSync(written).mtimeMs : ctx.now());
  updateEach(ctx, runMembers(ctx, round.entry), notSeenWorking);
}
