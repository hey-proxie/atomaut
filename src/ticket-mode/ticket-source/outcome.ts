// @ts-check
import { numberIn } from "../../lib/values/number-in.ts";
import type { ProposedEdit } from "../queue/queue-entries-and-outcomes.ts";
import { longAskRefusal } from "../wait-on/long-ask.ts";
import type { Checked, ParsedFile } from "./outcome.types.ts";
import { BOARD_KEYS,EDIT_KINDS, OUTCOME_KINDS, type OutcomeKind, STEP_KEY } from "./outcome/contract-fields.ts";
import { readEdit } from "./outcome/proposed-edit.ts";
import { pullRequests } from "./outcome/pull-requests.ts";
import { checkedOutcome, doneOutcome, needsHumanOutcome, workingOutcome } from "./outcome/reasoned-kinds.ts";
import { accept, isNonEmpty, isObject, isStepNumber, refuse, stepProblem, wroteInstead } from "./outcome/verdicts.ts";

/** The file a worker writes last, and the one thing the pool and the stop hook read to know a run has ended. `worker-files.ts` re-exports it, so its importers are unchanged. */
export const OUTCOME_FILE = "outcome.json";

/** One complete, concrete example of each outcome a worker may write, held to {@link checkOutcome} by a test (A11-118). */
export const OUTCOME_EXAMPLES: Readonly<Record<OutcomeKind, Readonly<Record<string, unknown>>>> = {
  "ready-pr": { kind: "ready-pr", prs: [{ repo: "example/app", url: "https://github.com/example/app/pull/1" }], reason: "Opened the pull request; its checks are running." },
  "draft-pr": { kind: "draft-pr", prs: [{ repo: "example/app", url: "https://github.com/example/app/pull/1" }], reason: "Opened the pull request as a draft." },
  done: { kind: "done", reason: "The ticket asks for one new test; it is on main and every Done-when item holds.", evidence: ["pnpm test: the new case passes, 12 of 12"] },
  checked: { kind: "checked", reason: "Read the ticket and the code it names: nothing needs to change here.", finished: false, left: "One Done-when item is a reading of the live board, which this run cannot take.", who: "the managing session" },
  "wrong-repo": { kind: "wrong-repo", where: "a11ign/screenreader-worker: the scheduler that fails this run lives there, not in this repository." },
  "needs-human": { kind: "needs-human", reason: "The one thing only a person can do or decide, and why: the release note is ready, and posting it to the forum is outward-facing.", escalation: "outward" },
  working: { kind: "working", reason: "The capture is running on the fleet; the board prompts me when job fj-2026-1025-a ends.", waitingOn: [{ fleetJob: "fj-2026-1025-a" }] },
  planned: { kind: "planned" },
  reviewed: { kind: "reviewed" },
  published: { kind: "published" },
  drafted: { kind: "drafted" },
};

/**
 * The brief's line for each example: a JSON object on one line, as the brief's outcome block shows it. PURE.
 * @param example one outcome example, its fields and their values
 */
const exampleLine = (example: Readonly<Record<string, unknown>>): string =>
  `{ ${Object.entries(example).map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(", ")} }`;

/**
 * The example lines of the kinds a brief may have its worker write, one per line. PURE.
 * @param kinds the kinds the brief lets its worker write
 */
export const outcomeExamples = (kinds: readonly OutcomeKind[]): string => kinds.map((kind) => exampleLine(OUTCOME_EXAMPLES[kind])).join("\n");

/**
 * Whether an outcome file written at `mtime` (ms) is stale under `mark`, the time its run was marked stale: a file at or before the mark is the one the run
 * parked on, so it is no outcome. No mark makes nothing stale, and a mark that is not a number makes everything stale (A11-152). PURE.
 * @param mtime when the outcome file was written, in ms
 * @param mark the time the run was marked stale, or undefined
 */
export const isStale = (mtime: number, mark: string | undefined): boolean => mark !== undefined && !(mtime > numberIn(mark));

/**
 * Whether a value names one of {@link OUTCOME_KINDS}.
 * @param value the value to test
 */
const isKind = (value: unknown): value is OutcomeKind => (OUTCOME_KINDS as readonly unknown[]).includes(value);

/**
 * The plan step a worker's outcome file says it is on (A11-219), or null when the file is no JSON object, writes none, or writes one that is not a whole number of 1 or more: the board
 * records what the worker wrote, and `checkOutcome` is what refuses the rest. PURE over the file's text.
 * @param text the outcome file's text
 */
export function writtenStep(text: string): number | null {
  try {
    const value: unknown = JSON.parse(text);
    return isObject(value) && isStepNumber(value[STEP_KEY]) ? value[STEP_KEY] : null;
  } catch {
    return null;
  }
}

/**
 * Whether a file's text is an outcome the contract accepts, and the outcome it is. A refusal names the field the contract wants, and what the file
 * wrote in its place, so the worker can fix it: the Stop hook shows that text and the pool records it. A `working` outcome whose session ask watches over time is refused too (A11-533). PURE over the file's text.
 * @param text the outcome file's text
 */
export function checkOutcome(text: string): Checked {
  const checked = rereadOutcome(text);
  const longAsk = checked.ok && checked.outcome.kind === "working" ? longAskRefusal(checked.outcome.waits ?? []) : null;
  return longAsk === null ? checked : refuse(`working ${longAsk}`);
}

/**
 * {@link checkOutcome} without the refusal of a session ask that watches over time: what the board reads of `text`, an outcome its worker already declared, so a run already waiting on such an ask keeps waiting (A11-533). PURE.
 * @param text the outcome file's text
 */
export function rereadOutcome(text: string): Checked {
  const parsed = parsedFileOf(text);
  return "refusal" in parsed ? parsed.refusal : kindOutcome(parsed.value);
}

/**
 * The parsed file `text`, or the refusal of a text that is not JSON. PURE.
 * @param text the outcome file's text
 */
function parsedFileOf(text: string): ParsedFile {
  try {
    return { value: JSON.parse(text) };
  } catch (error) {
    return { refusal: refuse(`the file is not JSON: ${String((error as Error)?.message ?? error).split("\n", 1)[0]}`) };
  }
}

/**
 * What the parsed file `value` is as an outcome, or the refusal naming what it holds instead. PURE.
 * @param value the parsed file
 */
function kindOutcome(value: unknown): Checked {
  if (Array.isArray(value)) return refuse("the file holds an array; it must be one object");
  if (!isObject(value)) return refuse("the file must hold one object");
  const { kind } = value;
  if (!isKind(kind)) {
    return refuse(kind === undefined ? `the file has no "kind": write one of ${OUTCOME_KINDS.join(", ")}` : `kind ${JSON.stringify(kind)} is not one of ${OUTCOME_KINDS.join(", ")}`);
  }
  if (value[STEP_KEY] !== undefined && !isStepNumber(value[STEP_KEY])) return refuse(stepProblem(value[STEP_KEY]));
  const edit = EDIT_KINDS.has(kind) && value.edit !== undefined ? readEdit(value.edit) : undefined;
  if (typeof edit === "string") return refuse(`${kind} edit ${edit}`);
  return kindOfOutcome(kind, value, edit);
}

/**
 * The outcome a file of `kind` is, read from `value` and the `edit` its worker proposed. A review run's pull requests are the ones the person approved, which the pool holds: `settle` puts them in. PURE.
 * @param kind the kind the file names
 * @param value the file's fields
 * @param edit the proposed edit, or undefined
 */
function kindOfOutcome(kind: OutcomeKind, value: Record<string, unknown>, edit: ProposedEdit | undefined): Checked {
  switch (kind) {
    case "ready-pr": case "draft-pr": { return pullRequests(kind, value); }
    case "done": { return doneOutcome(value, edit); }
    case "checked": { return checkedOutcome(value, edit); }
    case "needs-human": { return needsHumanOutcome(kind, value, edit); }
    case "working": { return workingOutcome(value); }
    case "wrong-repo": { return isNonEmpty(value.where) ? accept({ kind, where: value.where }) : refuse(`wrong-repo needs where: a string, ${wroteInstead(value, "where", ["where", STEP_KEY, ...BOARD_KEYS])}`); }
    case "reviewed": { return accept({ kind, prs: [] }); }
    case "planned": case "published": case "drafted": { return accept({ kind }); }
  }
}
