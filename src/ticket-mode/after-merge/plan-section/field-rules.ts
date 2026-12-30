// @ts-check
/**
 * The rules one check's fields are held to before the board records it.
 */
import { ESCALATION_IDS } from "../../decisions/escalation.ts";
import type { Runner } from "../checks.ts";
import type { PlannedCheck } from "../checks.types.ts";
import { parseObserve } from "../observe/spec-parsing.ts";
import { parseWindow } from "../observe/spec-parsing/window-text.ts";
import type { ObserveSpec } from "../observe/watch-model.types.ts";
import type { CheckFields, CheckInput, FieldValue, ObserveRefusalNeed, PlannedCheckFields, PlannedCheckInput, Written } from "../plan-section.types.ts";
import { WORK_TITLE_CHARS, workTitleOf } from "../work.ts";
import { PLANNED_EVIDENCE_CHARS } from "./format.ts";
import { unquoted } from "./written.ts";

const RUNNERS: readonly string[] = ["board", "agent", "ticket", "person"] satisfies readonly Runner[];

/** The fields of one check as a plan writes them, before they are held to the rules: the values of `Runner:`, `Escalation:`, `Observe:`, `Pass:`, `Window:`, `Ticket:`, `Reads:` and `Evidence:` by lower-case name. */

/** The chairman's session, which no field of a check may name as who runs it. */
const CHAIRMAN_SESSION = /\bchairman(?:'s|’s)?\s+session\b/i;

/**
 * A written check read as one the board can record, or why it is not. PURE.
 * @param written the check as written
 * @param written.line the check's quoted line
 * @param written.fields its fields, by lower-case name
 * @param written.spilled the names of the fields that went on past their own line
 */
export const plannedOf = ({ line, fields, spilled }: Written): PlannedCheck | string => plannedFrom(line, fields, spilled);

/**
 * One check's fields read as a check the board can record, or why they are not: the runner is `board`, `agent`, `ticket` or `person` (`session` is refused with the way to say it instead, and so is any field that names the
 * chairman's session), a `person` needs an item of the escalation list, a `board` needs an observe spec that parses with its pass condition and window, and the evidence is one line of the length the board keeps. PURE.
 * @param line the check's quoted line
 * @param fields the check's fields as written
 * @param spilled the names of the fields that went on past their own line
 */
export function plannedFrom(line: string, fields: CheckFields, spilled: ReadonlySet<string> = new Set()): PlannedCheck | string {
  const value = (name: string): string | undefined => (fields.has(name) ? unquoted(fields.get(name) ?? "") : undefined);
  return earlyRefusal(line, fields, value) ?? workFieldsRefusal({ line, fields, spilled, value }) ?? plannedObserved({ line, fields, spilled, value });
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
  return plannedCheck({ line, runner, escalation: value("escalation"), observe, evidence, delay, ticket: value("ticket"), reads: value("reads") });
}

/**
 * The refusal `Ticket:` and `Reads:` earn: a `ticket` check with no title of the length the board keeps, or either field on a runner that does not take it. Null when both fit the runner. PURE.
 * @param check the check's fields as read
 * @param check.line the check's quoted line
 * @param check.fields its fields, by lower-case name
 * @param check.spilled the names of the fields that went on past their own line
 * @param check.value how a field's value is read
 * @returns the refusal, or null
 */
function workFieldsRefusal({ line, fields, spilled, value }: CheckInput): string | null {
  const runner = value("runner") ?? "";
  if (runner !== "ticket" && fields.has("ticket")) return `"${line}" is the ${runner}'s and names a \`Ticket:\`, which only a \`ticket\` runner does`;
  if (runner !== "agent" && fields.has("reads")) return `"${line}" is the ${runner}'s and names \`Reads:\`, which only an \`agent\` runner does`;
  const isReadsCut = fields.has("reads") && (value("reads") === "" || spilled.has("reads"));
  if (isReadsCut) return `"${line}" needs its \`Reads:\` on one line`;
  const isTitled = !spilled.has("ticket") && workTitleOf(value("ticket")) !== null;
  return runner === "ticket" && !isTitled ? `"${line}" is a follow-up ticket's and needs \`Ticket:\`, the title of the work on one line of at most ${WORK_TITLE_CHARS} characters` : null;
}

/**
 * The refusals a check's fields earn before its observe spec is read: the line naming the chairman's session, a runner that is `session` or none of `board`, `agent`, `ticket` and `person`, an escalation item that is not on the list, and an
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
  if (!RUNNERS.includes(runner)) return `"${line}" has the runner "${runner}", which is not \`board\`, \`agent\`, \`ticket\` or \`person\``;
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
 * @param check.ticket the title of a `ticket` check's work
 * @param check.reads what an `agent` check says it only reads
 * @returns the planned check
 */
function plannedCheck(check: PlannedCheckFields): PlannedCheck {
  return { line: check.line, runner: check.runner as Runner, ...(check.escalation !== undefined && { escalation: check.escalation }), ...(typeof check.observe === "object" && { observe: check.observe }), evidence: check.evidence, ...(check.delay !== undefined && { window: check.delay }), ...(check.ticket !== undefined && { ticket: check.ticket }), ...(check.reads !== undefined && { reads: check.reads }) };
}
