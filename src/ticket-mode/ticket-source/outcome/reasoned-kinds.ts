// @ts-check
/** The kinds that stand on what the worker says: `done`, `checked`, `needs-human` and `working`, each held to its fields. */
import type { ProposedEdit } from "../../queue/queue-entries-and-outcomes.ts";
import { parseUntil,parseWaits } from "../../wait-on/wait-parse.ts";
import type { Checked, CheckedOutcome } from "../outcome.types.ts";
import { BOARD_KEYS, CHECKED_KEYS, STEP_KEY, WORKING_KEYS } from "./contract-fields.ts";
import { editField } from "./proposed-edit.ts";
import type { EscalationField,FinishedFields } from "./reasoned-kinds.types.ts";
import { accept, isNonEmpty, refuse, withReason, wrote,wroteInstead } from "./verdicts.ts";

/**
 * A `checked`, read from `value` beside the `edit` it may carry: its reason, and whether its ticket is finished (HEY-273), with what is `left` and `who` acts on it when it is not. One that does not say so is the near miss: accepted by the pool as a plain `checked`, so a run started on an
 * older release is no error, and refused by the hook. PURE.
 * @param value the fields the file wrote
 * @param edit the proposed edit, or undefined
 */
export function checkedOutcome(value: Record<string, unknown>, edit: ProposedEdit | undefined): Checked {
  const plain = withReason("checked", value, (reason) => ({ kind: "checked", reason, ...editField(edit) }));
  if (!plain.ok) return plain;
  const said = finishedFields(value);
  if (typeof said === "string") return { ok: true, exact: false, outcome: plain.outcome, problem: said };
  return accept({ ...plain.outcome, ...said } as CheckedOutcome);
}

/**
 * Whether a `checked` file's `value` says its ticket is finished, and what is left and who acts when it is not; or the field it is missing. PURE.
 * @param value the fields the file wrote
 */
function finishedFields(value: Record<string, unknown>): FinishedFields | string {
  const { finished, left, who, onlyAfterMerge = false } = value;
  const missing = (key: string, shape: string): string => `checked needs ${key}: ${shape}, ${wroteInstead(value, key, CHECKED_KEYS)}`;
  if (typeof finished !== "boolean") return missing("finished", "true or false");
  if (typeof onlyAfterMerge !== "boolean") return missing("onlyAfterMerge", "true or false");
  if (finished) return { finished };
  if (!isNonEmpty(left)) return missing("left", "a string saying what is left to do");
  if (!isNonEmpty(who)) return missing("who", "a string saying who acts on it");
  return { finished, left: left.trim(), who: who.trim(), ...(onlyAfterMerge && { onlyAfterMerge }) };
}

/**
 * A `needs-human` of `kind`, read from `value` beside the `edit` it may carry (A11-257). PURE.
 * @param kind the kind the file named
 * @param value the fields the file wrote
 * @param edit the proposed edit, or undefined
 */
export function needsHumanOutcome(kind: "needs-human", value: Record<string, unknown>, edit: ProposedEdit | undefined): Checked {
  const escalation = escalationField(value);
  if (typeof escalation === "string") return refuse(escalation);
  const { holdsMerge } = value;
  if (holdsMerge !== undefined && typeof holdsMerge !== "boolean") return refuse(`${kind} holdsMerge needs true or false, you wrote ${wrote(holdsMerge)}`);
  return withReason(kind, value, (reason) => ({ kind, reason, ...editField(edit), ...escalation, ...(holdsMerge === false && { holdsMerge }) }));
}

/**
 * A `done`: a reason, and evidence with one non-empty line per Done-when item (ADR 0021/0047: a prediction never fills an evidence field). PURE.
 * @param object the fields the file wrote
 * @param edit the proposed edit, or undefined
 */
export function doneOutcome(object: Record<string, unknown>, edit: ProposedEdit | undefined): Checked {
  const known = ["reason", "evidence", "edit", STEP_KEY, ...BOARD_KEYS];
  const { reason, evidence } = object;
  if (!isNonEmpty(reason)) return refuse(`done needs reason: a string, ${wroteInstead(object, "reason", known)}`);
  if (!Array.isArray(evidence)) return refuse(`done needs evidence: a list of lines, one per Done-when item, ${wroteInstead(object, "evidence", known)}`);
  if (evidence.length === 0) return refuse("done needs evidence: a list of lines, one per Done-when item, you wrote an empty list");
  const lines: unknown[] = evidence;
  const blank = lines.findIndex((line) => !isNonEmpty(line));
  if (blank !== -1) return refuse(`done evidence[${blank}] needs a non-empty line, you wrote ${wrote(lines[blank])}`);
  return accept({ kind: "done", reason: reason.trim(), evidence: lines.filter(isNonEmpty).map((line) => line.trim()), ...editField(edit) });
}

/**
 * A `working`: a non-empty `reason`, and optionally `waitingOn` and `until`, the ISO time the board reads as the bound of the wait (A11-236). `waitingOn` is a string naming background work the worker's own shell or
 * Monitor holds (an undeclared wait), or a list of the events the board reads for it (A11-245: a declared wait, checked by `parseWaits`). A plain `working` with a reason alone is still valid. PURE.
 * @param object the fields the file wrote
 */
export function workingOutcome(object: Record<string, unknown>): Checked {
  const { reason, waitingOn, until } = object;
  if (!isNonEmpty(reason)) return refuse(`working needs reason: a string, ${wroteInstead(object, "reason", WORKING_KEYS)}`);
  const waits = Array.isArray(waitingOn) ? parseWaits(waitingOn) : undefined;
  if (typeof waits === "string") return refuse(`working ${waits}`);
  if (waitingOn !== undefined && waits === undefined && !isNonEmpty(waitingOn)) return refuse(`working waitingOn needs a string naming the background job or a list of the events to wait on, you wrote ${wrote(waitingOn)}`);
  const deadline = until === undefined ? undefined : parseUntil(until);
  if (typeof deadline === "string") return refuse(`working ${deadline}`);
  const named = waits === undefined && typeof waitingOn === "string" ? { waitingOn: waitingOn.trim() } : {};
  return accept({ kind: "working", reason, ...named, ...(waits !== undefined && { waits }), ...(deadline !== undefined && { until: deadline }) });
}

/**
 * The item of the escalation list a `needs-human` names (A11-257), as written: a string, or nothing. Whether the id is on the list is not the file's contract: the Stop hook refuses an off-list stop and the board marks
 * one, because the board also writes `needs-human` for its own failures. A value that is not a string is refused here. PURE.
 * @param object the fields the file wrote
 */
function escalationField(object: Record<string, unknown>): EscalationField | string {
  const { escalation } = object;
  if (escalation === undefined) return {};
  return isNonEmpty(escalation) ? { escalation: escalation.trim() } : `needs-human escalation needs the id of an item of the escalation list, a string, you wrote ${wrote(escalation)}`;
}
