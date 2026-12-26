// @ts-check
import { afterMergeLines } from "../brief-text/done-when.ts";
import { ESCALATION_IDS } from "../decisions/escalation.ts";
import { isBoardMoved } from "../pool-ticket-text/after-merge-move.ts";
import { linesOf, sectionEnd } from "../decisions/ticket-decisions.ts";
import type { Line } from "../decisions/ticket-decisions.types.ts";
import { OBSERVE_FORMS, parseObserve, parseWindow, WINDOWED_KINDS } from "./observe.ts";
import type { ObserveSpec } from "./observe.ts";
import { lineKey, doesNameLine, EVIDENCE_CHARS, isPlannedRunnerNeeded } from "./checks.ts";
import type { Runner } from "./checks.ts";
import type { PlannedCheck } from "./checks.types.ts";
import type { BulletRead, CheckFields, CheckInput, Cursor, FieldValue, ObserveRefusalNeed, PlannedCheckFields, PlannedCheckInput, PlannedChecksReading, Written } from "./plan-section.types.ts";
import type { Move } from "../pool-ticket-text/after-merge-move.types.ts";

/** The plan section the planner names each After-merge check's runner in. */
export const AFTER_MERGE_CHECKS_HEADING = "## After-merge checks";

/** The longest a plan's `Evidence:` line may be. */
export const PLANNED_EVIDENCE_CHARS = 200;

/** What a planner of an `agent` check is told of the record its verifier run can leave. */
export const VERIFIER_RECORD_RULE = `A verifier run posts nothing: only its one evidence line, of at most ${EVIDENCE_CHARS} characters, reaches the ticket, so an \`agent\` check's \`Evidence:\` asks for no more than that line can hold.`;

/**
 * The exact shape of the section, as the planner brief shows it and as the board's send-back file repeats it, so the two can never describe two formats. The worked examples are generic, since atomaut is public, so no organisation's own names go in them.
 * Their examples sit inside fences, which {@link sectionLines} skips, so a plan that copies them into its prose is not read as a check.
 */
export const AFTER_MERGE_CHECKS_FORMAT = [
  `The exact format of the \`${AFTER_MERGE_CHECKS_HEADING}\` section:`,
  "",
  "```md",
  AFTER_MERGE_CHECKS_HEADING,
  "",
  "- `<the After-merge line, copied verbatim from the ticket>`",
  "  - Runner: board | agent | person",
  "  - Escalation: <id>            (only for a `person` runner)",
  "  - Observe: <spec>             (only for a `board` runner)",
  "  - Pass: absent | present      (only for a windowed `Observe:` spec)",
  "  - Window: <30m | 6h | 7d>     (for a windowed `Observe:` spec, or for an `agent` check that cannot be run until that long after release)",
  `  - Evidence: <one line, at most ${PLANNED_EVIDENCE_CHARS} characters: what would close it>`,
  "```",
  "",
  "- Copy the line from the ticket's `### After merge` (or from your `## Moved to After merge`); inner quotes and spacing are matched forgivingly, but the words must be the ticket's.",
  "- A line that holds a backtick goes inside double backticks.",
  `- \`Evidence:\` is one line of at most ${PLANNED_EVIDENCE_CHARS} characters, with no line break.`,
  "- `Escalation:`, `Observe:`, `Pass:` and `Window:` only when they apply.",
  "- `session` is not a runner, and no field names the chairman's session: the org verifies its own work.",
  `- ${VERIFIER_RECORD_RULE}`,
  "",
  "A worked example of a `board` check, and of an `agent` check:",
  "",
  "```md",
  AFTER_MERGE_CHECKS_HEADING,
  "",
  "- `For a week after release, no run is lost in a restart.`",
  "  - Runner: board",
  "  - Observe: run-log finished \"lost in a restart\"",
  "  - Pass: absent",
  "  - Window: 7d",
  "  - Evidence: the run log of every ticket, quoted if a run was lost",
  "",
  "- `The next release's settings page shows the new field.`",
  "  - Runner: agent",
  "  - Evidence: open the settings page on the host and put the new field's label, as the page shows it, in your evidence line",
  "```",
].join("\n");

/** What the planner brief says of a ticket's After-merge lines, in the single brief and the batch's, and the exact format of the section that answers it. */
export const AFTER_MERGE_CHECKS_RULE = "When the ticket's Done-when has `### After merge` lines, or your plan moves a line there, name who runs each one after merge: "
  + `list them in a plan section \`${AFTER_MERGE_CHECKS_HEADING}\`, one bullet per line, as \`\` - \`<the After-merge line, quoted exactly>\` \`\`, with these bullets indented under it: `
  + "`- Runner: board`, `agent` or `person`; `- Escalation: <id>`, for a `person` runner, the id of the escalation list's item the check needs the person for; "
  + `\`- Observe: <spec>\`, for a \`board\` runner only, one of ${OBSERVE_FORMS.map((form) => `\`${form}\``).join(", ")}; `
  + `\`- Pass: absent | present\` and \`- Window: <30m | 6h | 7d>\`, for the windowed specs (${WINDOWED_KINDS.map((kind) => `\`${kind}\``).join(", ")}); `
  + "an `agent` check that cannot be run until some time after release (\"7 days after release\") takes `- Window:` alone, and the board does not start its verifier run until the window has ended; "
  + `and \`- Evidence: <one line of at most ${PLANNED_EVIDENCE_CHARS} characters saying what would close it>\`, always. `
  + "The org verifies its own work: `session` is not a runner, and the board sends the plan back if it names it or names the chairman's session in any field. "
  + "`board` is for a check the board sees by itself, and it never needs a person: it names its source in `Observe:`, a pass condition and a window. A week-long check (\"for a week, no X happens\") is a `board` check with `Pass: absent` and `Window: 7d`: it passes when the window closes clean, and fails on the first breach, citing the event. "
  + "The window begins when the ticket's change is in a release installed on the host. A source the board cannot read, or a window that closes without the event a `present` check waits for, hands the check to an `agent`. "
  + "`agent` is for everything else the org can do: once the change is in an installed release the board starts a short verifier run, which carries the line and your `Evidence:`, does what the line says on the host, and records passed or failed with evidence; write `Evidence:` so that run knows what to do and what to quote. "
  + "`person` is only for a check on the escalation list: something only a person may do (outward-facing, money or access, a product decision the person reserved, ...). A check a person would merely run is an `agent` check. "
  + "Quote a line that holds a backtick inside double backticks. The board refuses a plan whose section quotes a line that is not one of the ticket's After-merge lines or the lines your plan moves there, and a plan that leaves out an After-merge line. "
  + `A refusal comes back to you from the board, at most twice, with this format; fix the section and write \`planned\` again.\n\n${AFTER_MERGE_CHECKS_FORMAT}`;

const SECTION_LEVEL = 2;
const HEADING = /^##(?!#)\s+after[\s-]*merge\s+checks\s*$/i;
/** A bullet, with the indent before its marker and its text. */
const BULLET = /^(\s*)[-*]\s+(.*?)\s*$/;
/** A check's bullet: the line in a code span of any number of backticks. */
const QUOTE = /^(`+)\s?(.+?)\s?\1$/;
/** A field of a check: `<Name>: <value>`, the value maybe in a code span. */
const FIELD = /^(\w+):\s*(.*)$/;
const RUNNERS: readonly string[] = ["board", "agent", "person"] satisfies readonly Runner[];

/** A check's bullet as written: its quoted line, the fields under it by lower-case name, and the names of the fields that went on past their own line. */

/**
 * The value of a field, without the code span it may be written in. PURE.
 * @param value the field's value as written
 */
const unquoted = (value: string): string => value.trim().replace(/^`+\s?(.*?)\s?`+$/, "$1");

/**
 * How many characters of white space a line starts with. PURE.
 * @param text the line
 */
const indentOf = (text: string): number => text.length - text.trimStart().length;

/** The fields of one check as a plan writes them, before they are held to the rules: the values of `Runner:`, `Escalation:`, `Observe:`, `Pass:`, `Window:` and `Evidence:` by lower-case name. */

/** The chairman's session, which no field of a check may name as who runs it. */
const CHAIRMAN_SESSION = /\bchairman(?:'s|’s)?\s+session\b/i;

/**
 * A written check read as one the board can record, or why it is not. PURE.
 * @param written the check as written
 * @param written.line the check's quoted line
 * @param written.fields its fields, by lower-case name
 * @param written.spilled the names of the fields that went on past their own line
 */
const plannedOf = ({ line, fields, spilled }: Written): PlannedCheck | string => plannedFrom(line, fields, spilled);

/**
 * One check's fields read as a check the board can record, or why they are not: the runner is `board`, `agent` or `person` (`session` is refused with the way to say it instead, and so is any field that names the
 * chairman's session), a `person` needs an item of the escalation list, a `board` needs an observe spec that parses with its pass condition and window, and the evidence is one line of the length the board keeps. PURE.
 * @param line the check's quoted line
 * @param fields the check's fields as written
 * @param spilled the names of the fields that went on past their own line
 */
export function plannedFrom(line: string, fields: CheckFields, spilled: ReadonlySet<string> = new Set()): PlannedCheck | string {
  const value = (name: string): string | undefined => (fields.has(name) ? unquoted(fields.get(name) ?? "") : undefined);
  return earlyRefusal(line, fields, value) ?? plannedObserved({ line, fields, spilled, value });
}


function plannedObserved(check: CheckInput): PlannedCheck | string {
  const { line, fields, value } = check;
  const runner = value("runner") ?? "";
  const observeText = value("observe");
  const observeRefusal = observeRefusalOf({ line, runner, observeText, fields });
  if (observeRefusal !== null) return observeRefusal;
  const observe = observeText === undefined ? undefined : parseObserve(observeText, { pass: value("pass"), window: value("window") });
  return boardObserveRefusal(line, runner, observe) ?? plannedWithEvidence({ ...check, runner, observe });
}

function plannedWithEvidence(check: PlannedCheckInput): PlannedCheck | string {
  const { line, fields, spilled, value, runner, observe } = check;
  const evidence = fields.get("evidence") ?? "";
  const evidenceRefusal = evidenceRefusalOf(line, evidence, spilled);
  if (evidenceRefusal !== null) return evidenceRefusal;
  const delay = agentWindow(runner, fields, value);
  if (typeof delay === "string") return `"${line}" is the agent's and ${delay}`;
  return plannedCheck({ line, runner, escalation: value("escalation"), observe, evidence, delay });
}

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
 * The lines under each `## After-merge checks` heading of a plan, outside a fence. PURE.
 * @param plan the text of one plan
 */
function sectionLines(plan: string): Line[] {
  const lines = linesOf(plan);
  return lines.flatMap(({ text, fenced }, at) => (!fenced && HEADING.test(text.trimEnd()) ? lines.slice(at + 1, sectionEnd(lines, at, SECTION_LEVEL)) : []));
}

/**
 * The checks a section's lines write, or why a bullet is not one: a top-level bullet is a quoted line, and the bullets indented under it are its fields. PURE.
 * @param lines the lines of a section
 */
function writtenChecks(lines: readonly Line[]): Written[] | string {
  const refusal = bulletRefusal(lines);
  if (refusal !== null) return refusal;
  const written: Written[] = [];
  let cursor: Cursor = { top: -1, field: null };
  for (const each of lines) {
    cursor = writtenLine(each, written, cursor);
  }
  return written;
}

/**
 * Reads one line of the section onward from `cursor`: where the reading of the section stands, the indent of the current top-level bullet and the field the bullets under it are on.
 * @param line the line, with its text and whether it is in a fence
 * @param line.text the line's text
 * @param line.fenced whether the line is inside a code fence
 * @param written the checks written so far, which the line may add to or continue
 * @param cursor where the reading of the section stands before this line
 */
function writtenLine({ text, fenced }: Line, written: Written[], cursor: Cursor): Cursor {
  if (fenced || text.trim() === "") return cursor;
  const bullet = BULLET.exec(text);
  const last = written.at(-1);
  if (isStartOfCheck(bullet, cursor.top)) return startCheck(bullet, written);
  if (bullet !== null && last !== undefined) return readField(bullet, last, cursor);
  if (last !== undefined && cursor.field !== null && indentOf(text) > cursor.top) last.spilled.add(cursor.field);
  return cursor;
}

function startCheck(bullet: RegExpExecArray, written: Written[]): Cursor {
  written.push({ line: QUOTE.exec(bullet[2])?.[2].trim() ?? "", fields: new Map(), spilled: new Set() });
  return { top: bullet[1].length, field: null };
}

function readField(bullet: RegExpExecArray, last: Written, cursor: Cursor): Cursor {
  const [, name, value] = FIELD.exec(bullet[2]) ?? [];
  const field = name === undefined ? null : name.toLowerCase();
  if (field !== null) last.fields.set(field, value.trim());
  return { top: cursor.top, field };
}

/**
 * Whether the bullet starts a new top-level check: it is a bullet, and either no check has started or the bullet sits at or above the current top level.
 * @param bullet the bullet match, or null when the line is not a bullet
 * @param top the current top level's indent, or -1 before any check
 * @returns whether the bullet starts a new check
 */
function isStartOfCheck(bullet: RegExpExecArray | null, top: number): bullet is RegExpExecArray {
  if (bullet === null) return false;
  return top === -1 || bullet[1].length <= top;
}


function bulletRefusal(lines: readonly Line[]): string | null {
  let read: BulletRead = { refusal: null, top: -1 };
  for (const each of lines) {
    read = bulletLine(each, read.top);
    if (read.refusal !== null) return read.refusal;
  }
  return null;
}

function bulletLine({ text, fenced }: Line, top: number): BulletRead {
  if (fenced || text.trim() === "") return { refusal: null, top };
  const bullet = BULLET.exec(text);
  if (!isStartOfCheck(bullet, top)) return { refusal: null, top };
  const refusal = QUOTE.exec(bullet[2]) === null ? `its bullet "${bullet[2]}" is not \`\` - \`<the After-merge line>\` \`\`` : null;
  return { refusal, top: bullet[1].length };
}

/**
 * Why the plans' `## After-merge checks` sections are refused against the ticket's `description` as the planner read it and the lines the plan moves to After merge, or null when they are not: a check
 * the board cannot record, a quoted line that is not one of the ticket's After-merge lines (compared by {@link lineKey}: quotes, backticks and white space aside), a moved one, or one the board moved already, or an
 * After-merge line that the section leaves out and whose owner is nobody, a session or the person. Such a line waited on the session or the person. An unattended planner cannot edit the ticket, and a line with no runner would wait on no one, so the plan must give each one a runner. A line the board moved names its `who`, however
 * long, so it needs no bullet. PURE.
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
  const unlisted = ticketLines.find(({ line, owner }) => isPlannedRunnerNeeded(owner) && !isBoardMoved(line) && read.checks.every((check) => !doesNameLine(check.line, line)));
  return unlisted === undefined ? null
    : `the ticket's After-merge line "${unlisted.line}" has no runner in the plan: add it to the plan's \`${AFTER_MERGE_CHECKS_HEADING}\` section with its runner (\`board\`, \`agent\` or \`person\`)`;
}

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

/**
 * The refusals a check's fields earn before its observe spec is read: the line naming the chairman's session, a runner that is `session` or none of `board`, `agent` and `person`, an escalation item that is not on the list, and an
 * escalation item named by the wrong runner. Null when the fields pass all of them. PURE.
 * @param line the check's quoted line
 * @param fields the check's fields as written
 * @param value how a field's value is read, without the code span it may be written in
 * @returns the refusal, or null
 */
function earlyRefusal(line: string, fields: CheckFields, value: FieldValue): string | null {
  const named = fields.entries().find(([, text]) => CHAIRMAN_SESSION.test(text));
  if (named !== undefined) return `"${line}" names the chairman's session in its ${named[0]}, which runs no check: the org verifies its own work, so give the line the runner \`board\` or \`agent\``;
  const runner = value("runner") ?? "";
  if (runner.toLowerCase() === "session") return `"${line}" has the runner "${runner}", which is no runner: the person's session runs no check. Use \`board\` (with \`Observe:\`) for what the board can see, \`agent\` for a verifier run after release, or \`person\` with an \`Escalation:\` item`;
  if (!RUNNERS.includes(runner)) return `"${line}" has the runner "${runner}", which is not \`board\`, \`agent\` or \`person\``;
  const escalation = value("escalation");
  if (escalation !== undefined && !ESCALATION_IDS.includes(escalation)) return `"${line}" names the escalation item "${escalation}", which is not on the list (${ESCALATION_IDS.join(", ")})`;
  if (runner === "person" && escalation === undefined) return `"${line}" is the person's and names no escalation item: a check the person would run that is not on the list is an \`agent\` check`;
  if (runner !== "person" && escalation !== undefined) return `"${line}" is the ${runner}'s and names an escalation item, which only a \`person\` runner does`;
  return null;
}

/**
 * The refusal a runner that is not the board's earns for naming what the board observes: an `Observe:` spec, a `Pass:` condition, or a `Window:`, which only a `board` runner does. Null when it names none. PURE.
 * @param need what the refusal judges
 * @param need.line the check's quoted line
 * @param need.runner the check's runner
 * @param need.observeText the `Observe:` value as written, if any
 * @param need.fields the check's fields as written
 * @returns the refusal, or null
 */
function observeRefusalOf(need: ObserveRefusalNeed): string | null {
  const { line, runner, observeText, fields } = need;
  const givesObserve = observeText !== undefined || fields.has("pass") || (runner !== "agent" && fields.has("window"));
  if (runner !== "board" && givesObserve) return `"${line}" is the ${runner}'s and names what the board observes (Observe, Pass or Window), which only a \`board\` runner does`;
  return null;
}

/**
 * The refusal the board's runner earns for an observe spec that cannot be read: one that is missing, or one that parses to a refusal. Null for any other runner, and for one whose spec parses. PURE.
 * @param line the check's quoted line
 * @param runner the check's runner
 * @param observe the parsed observe spec, its refusal, or undefined
 * @returns the refusal, or null
 */
function boardObserveRefusal(line: string, runner: string, observe: ObserveSpec | string | undefined): string | null {
  const isUnreadable = observe === undefined || typeof observe === "string";
  if (runner === "board" && isUnreadable) return `"${line}" is the board's and its observe spec ${observe ?? "is missing"}`;
  return null;
}

/**
 * The refusal the evidence earns: none at all or one that spilled past its own line, or more characters than the board keeps. Null when the evidence is one line of that length. PURE.
 * @param line the check's quoted line
 * @param evidence the evidence as written
 * @param spilled the names of the fields that went on past their own line
 * @returns the refusal, or null
 */
function evidenceRefusalOf(line: string, evidence: string, spilled: ReadonlySet<string>): string | null {
  if (evidence === "" || spilled.has("evidence")) return `"${line}" needs its evidence on one line`;
  if (evidence.length > PLANNED_EVIDENCE_CHARS) return `"${line}" gives evidence of ${evidence.length} characters, more than ${PLANNED_EVIDENCE_CHARS}: shorten it to one line of at most ${PLANNED_EVIDENCE_CHARS}`;
  return null;
}

/**
 * The delay an `agent` check's `Window:` parses to: its refusal when the window is no window, undefined for any other runner and for one with no window. PURE.
 * @param runner the check's runner
 * @param fields the check's fields as written
 * @param value how a field's value is read, without the code span it may be written in
 * @returns the delay, its refusal, or undefined
 */
function agentWindow(runner: string, fields: CheckFields, value: FieldValue): number | string | undefined {
  return runner === "agent" && fields.has("window") ? parseWindow(value("window")) : undefined;
}

/**
 * The check the board records: its quoted line and runner, and the escalation, observe and window fields it earned. PURE.
 * @param check what the fields read as
 * @param check.line the check's quoted line
 * @param check.runner the check's runner
 * @param check.escalation the escalation item, if any
 * @param check.observe the parsed observe spec, its refusal, or undefined
 * @param check.evidence the evidence as written
 * @param check.delay the agent's window delay, or undefined
 * @returns the planned check
 */
function plannedCheck(check: PlannedCheckFields): PlannedCheck {
  return { line: check.line, runner: check.runner as Runner, ...(check.escalation === undefined ? {} : { escalation: check.escalation }), ...(typeof check.observe === "object" ? { observe: check.observe } : {}), evidence: check.evidence, ...(check.delay === undefined ? {} : { window: check.delay }) };
}
