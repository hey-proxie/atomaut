// @ts-check
import { parseUntil, parseWaits } from "../wait-on/wait-parse.ts";
import { longAskRefusal } from "../wait-on/long-ask.ts";
import { declaredRemains } from "./declared-remains.ts";
import type { ProposedEdit, PullRequest, WrittenOutcome } from "../queue/queue-entries-and-outcomes.ts";

/** The file a worker writes last, and the one thing the pool and the stop hook read to know a run has ended. `worker-files.ts` re-exports it, so its importers are unchanged. */
export const OUTCOME_FILE = "outcome.json";

/** Every kind a worker's outcome file may name: the run kinds' outcomes, and the publish and new-ticket runs' own (A11-118). */
export const OUTCOME_KINDS = ["ready-pr", "draft-pr", "done", "checked", "wrong-repo", "needs-human", "working", "planned", "reviewed", "published", "drafted"] as const;

/** One kind a worker's outcome file may name. */
export type OutcomeKind = (typeof OUTCOME_KINDS)[number];

/** What a file may hold once it is read: an outcome the pool records, or the publish and new-ticket runs' kinds, which their own readers use. */
export type CheckedOutcome = WrittenOutcome | Readonly<{ kind: "published" }> | Readonly<{ kind: "drafted" }>;

/**
 * The result of checking a file. `ok` and `exact` is what the contract asks. `ok` without `exact` is the near miss, which the pool accepts and the
 * Stop hook refuses: it carries the `problem` the hook names. `!ok` carries the problem the same way. PURE.
 */
export type Checked =
  | Readonly<{ ok: true; exact: true; outcome: CheckedOutcome }>
  | Readonly<{ ok: true; exact: false; outcome: CheckedOutcome; problem: string }>
  | Readonly<{ ok: false; problem: string }>;

/** The field every kind may carry beside its own: the plan step the worker is on (A11-219). */
const STEP_KEY = "currentStep";

/**
 * The fields the BOARD writes into a finished run's file beside what the worker wrote (HEY-171): the pull requests that merged, each with its address, the commit that merged it and when (ISO), and the pull requests closed unmerged, each with its address and when.
 * The worker never writes them, the kind is never changed by them, and every kind may carry them, so a file the board rewrote reads as exact.
 */
export const BOARD_KEYS = ["merged", "closed"] as const;

/** A pull request of a run that merged, as the board records it in the run's outcome file: where, the full SHA of the commit that merged it, and when (ISO), each null when the code host did not say. */
export type MergedPull = Readonly<{ url: string; commit: string | null; at: string | null }>;

/** A pull request of a run that closed unmerged, as the board records it in the run's outcome file: where, and when (ISO) when the code host said. */
export type ClosedPull = Readonly<{ url: string; at: string | null }>;

/** The fields a pull request outcome's contract names, and the one a near miss may carry instead of `prs`. */
const PULL_KEYS = ["prs", "reason", "partial", STEP_KEY, ...BOARD_KEYS];

/** The fields a reason-bearing outcome's contract names: its reason, and the edit a kind may carry. */
const REASON_KEYS = ["reason", "edit", "escalation", "holdsMerge", STEP_KEY, ...BOARD_KEYS];

/** The fields a `checked` outcome's contract names: those of a reason-bearing one, and whether the ticket is finished (HEY-273). */
const CHECKED_KEYS = [...REASON_KEYS, "finished", "left", "who"];

/** The fields a `working` outcome's contract names beside its reason: what it waits on (a job, or the events the board reads) and the time it expects to be woken by (A11-236, A11-245). */
const WORKING_KEYS = ["reason", "waitingOn", "until", STEP_KEY, ...BOARD_KEYS];

/** The kinds that may carry a proposed edit (A11-91): the three in which the worker has read its ticket closely. */
const EDIT_KINDS: ReadonlySet<string> = new Set(["done", "checked", "needs-human"]);

/** The longest title a worker may propose for its ticket, in characters (A11-91). */
const TITLE_CHARS = 255;

/** The longest description a worker may propose for its ticket, in characters (A11-91). */
const DESCRIPTION_CHARS = 60_000;

/** A GitHub pull request's address, with its owner and repository: the repository a near miss is given. */
const PULL_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+(?:[/?#]\S*)?$/;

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
export const isStale = (mtime: number, mark: string | undefined): boolean => mark !== undefined && !(mtime > Number.parseFloat(mark));

/**
 * Whether a value is text with something in it: the shape every named string field must have.
 * @param value the value to test
 */
const nonEmpty = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/**
 * Whether a value is a JSON object, not a list, a string or null.
 * @param value the value to test
 */
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Whether a value names one of {@link OUTCOME_KINDS}.
 * @param value the value to test
 */
const isKind = (value: unknown): value is OutcomeKind => (OUTCOME_KINDS as readonly unknown[]).includes(value);

/**
 * Whether a value is a plan step's number: a whole number of 1 or more.
 * @param value the value to test
 */
const isStepNumber = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1;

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
 * A refusal, with the problem the Stop hook names and the pool records. PURE.
 * @param problem what the worker must fix, as the Stop hook shows it
 */
const refuse = (problem: string): Checked => ({ ok: false, problem });

/**
 * An accepted outcome that meets the contract exactly. PURE.
 * @param outcome the outcome the file wrote, read in full
 */
const accept = (outcome: CheckedOutcome): Checked => ({ ok: true, exact: true, outcome });

/**
 * Whether a title is one line of 1 to {@link TITLE_CHARS} characters, as the board writes it (A11-91). PURE.
 * @param title the title the worker proposed
 */
const fitsTitle = (title: unknown): title is string => typeof title === "string" && title.trim() !== "" && title.length <= TITLE_CHARS && !title.includes("\n");

/**
 * Whether a description is text of up to {@link DESCRIPTION_CHARS} characters (A11-91). PURE.
 * @param description the description the worker proposed
 */
const fitsDescription = (description: unknown): description is string => typeof description === "string" && description.length <= DESCRIPTION_CHARS;

/**
 * The outcome field that carries a proposed edit, or nothing when the worker proposed none (A11-91). PURE.
 * @param edit the edit the worker proposed, or undefined
 */
const editField = (edit: ProposedEdit | undefined): Readonly<{ edit?: ProposedEdit }> => (edit === undefined ? {} : { edit });

/**
 * A pull request outcome's `partial` declaration, what remains of the ticket, when the worker wrote one (A11-92). PURE.
 * @param value the fields the file wrote
 */
const partialOf = (value: Readonly<Record<string, unknown>>): { partial?: string } => {
  const remains = typeof value.partial === "string" ? declaredRemains(value.partial) : null;
  return remains === null ? {} : { partial: remains };
};

/**
 * A pull request outcome of the kind its file named. PURE.
 * @param kind the kind the file named
 * @param prs the pull requests the outcome holds
 * @param object the fields the file wrote
 */
const pullOutcome = (kind: "ready-pr" | "draft-pr", prs: readonly PullRequest[], object: Readonly<Record<string, unknown>>): WrittenOutcome => ({ kind, prs, ...partialOf(object) });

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
function parsedFileOf(text: string): { value: unknown } | { refusal: Checked } {
  try {
    return { value: JSON.parse(text) };
  } catch (err) {
    return { refusal: refuse(`the file is not JSON: ${String((err as Error)?.message ?? err).split("\n")[0]}`) };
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
    case "ready-pr": case "draft-pr": return pullRequests(kind, value);
    case "done": return doneOutcome(value, edit);
    case "checked": return checkedOutcome(value, edit);
    case "needs-human": return needsHumanOutcome(kind, value, edit);
    case "working": return workingOutcome(value);
    case "wrong-repo": return nonEmpty(value.where) ? accept({ kind, where: value.where }) : refuse(`wrong-repo needs where: a string, ${wroteInstead(value, "where", ["where", STEP_KEY, ...BOARD_KEYS])}`);
    case "reviewed": return accept({ kind, prs: [] });
    case "planned": case "published": case "drafted": return accept({ kind });
  }
}

/**
 * A `checked`, read from `value` beside the `edit` it may carry: its reason, and whether its ticket is finished (HEY-273), with what is `left` and `who` acts on it when it is not. One that does not say so is the near miss: accepted by the pool as a plain `checked`, so a run started on an
 * older release is no error, and refused by the hook. PURE.
 * @param value the fields the file wrote
 * @param edit the proposed edit, or undefined
 */
function checkedOutcome(value: Record<string, unknown>, edit: ProposedEdit | undefined): Checked {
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
function finishedFields(value: Record<string, unknown>): Readonly<{ finished: boolean; left?: string; who?: string }> | string {
  const { finished, left, who } = value;
  const missing = (key: string, shape: string): string => `checked needs ${key}: ${shape}, ${wroteInstead(value, key, CHECKED_KEYS)}`;
  if (typeof finished !== "boolean") return missing("finished", "true or false");
  if (finished) return { finished };
  if (!nonEmpty(left)) return missing("left", "a string saying what is left to do");
  return nonEmpty(who) ? { finished, left: left.trim(), who: who.trim() } : missing("who", "a string saying who acts on it");
}

/**
 * A `needs-human` of `kind`, read from `value` beside the `edit` it may carry (A11-257). PURE.
 * @param kind the kind the file named
 * @param value the fields the file wrote
 * @param edit the proposed edit, or undefined
 */
function needsHumanOutcome(kind: "needs-human", value: Record<string, unknown>, edit: ProposedEdit | undefined): Checked {
  const escalation = escalationField(value);
  if (typeof escalation === "string") return refuse(escalation);
  const { holdsMerge } = value;
  if (holdsMerge !== undefined && typeof holdsMerge !== "boolean") return refuse(`${kind} holdsMerge needs true or false, you wrote ${wrote(holdsMerge)}`);
  return withReason(kind, value, (reason) => ({ kind, reason, ...editField(edit), ...escalation, ...(holdsMerge === false ? { holdsMerge } : {}) }));
}

/**
 * What a file wrote where the contract wants `key`: the value it holds, or the keys it has beyond the contract's (`known`), or that it has none of
 * those. The contract's keys are never named as extra. PURE.
 * @param object the fields the file wrote
 * @param key the field the contract wants
 * @param known the fields the contract names
 */
function wroteInstead(object: Record<string, unknown>, key: string, known: readonly string[]): string {
  if (key in object) return `you wrote ${wrote(object[key])}`;
  const extra = Object.keys(object).filter((name) => name !== "kind" && !known.includes(name));
  return extra.length > 0 ? `you wrote ${extra.join(", ")}` : `you wrote no ${key}`;
}

/**
 * What a value is, as a refusal names it: a list, a string, an empty string, or its type. PURE.
 * @param value the value a refusal names
 */
function wrote(value: unknown): string {
  if (value === undefined) return "nothing";
  if (value === null) return "null";
  if (Array.isArray(value)) return value.length === 0 ? "an empty list" : "a list";
  if (typeof value === "string") return value.trim() === "" ? "an empty string" : "a string";
  if (typeof value === "object") return "an object";
  return `a ${typeof value}`;
}

/**
 * A `done`: a reason, and evidence with one non-empty line per Done-when item (ADR 0021/0047: a prediction never fills an evidence field). PURE.
 * @param object the fields the file wrote
 * @param edit the proposed edit, or undefined
 */
function doneOutcome(object: Record<string, unknown>, edit: ProposedEdit | undefined): Checked {
  const known = ["reason", "evidence", "edit", STEP_KEY, ...BOARD_KEYS];
  const { reason, evidence } = object;
  if (!nonEmpty(reason)) return refuse(`done needs reason: a string, ${wroteInstead(object, "reason", known)}`);
  if (!Array.isArray(evidence)) return refuse(`done needs evidence: a list of lines, one per Done-when item, ${wroteInstead(object, "evidence", known)}`);
  if (evidence.length === 0) return refuse("done needs evidence: a list of lines, one per Done-when item, you wrote an empty list");
  const lines: unknown[] = evidence;
  const blank = lines.findIndex((line) => !nonEmpty(line));
  if (blank !== -1) return refuse(`done evidence[${blank}] needs a non-empty line, you wrote ${wrote(lines[blank])}`);
  return accept({ kind: "done", reason: reason.trim(), evidence: lines.filter(nonEmpty).map((line) => line.trim()), ...editField(edit) });
}

/**
 * A `working`: a non-empty `reason`, and optionally `waitingOn` and `until`, the ISO time the board reads as the bound of the wait (A11-236). `waitingOn` is a string naming background work the worker's own shell or
 * Monitor holds (an undeclared wait), or a list of the events the board reads for it (A11-245: a declared wait, checked by `parseWaits`). A plain `working` with a reason alone is still valid. PURE.
 * @param object the fields the file wrote
 */
function workingOutcome(object: Record<string, unknown>): Checked {
  const { reason, waitingOn, until } = object;
  if (!nonEmpty(reason)) return refuse(`working needs reason: a string, ${wroteInstead(object, "reason", WORKING_KEYS)}`);
  const waits = Array.isArray(waitingOn) ? parseWaits(waitingOn) : undefined;
  if (typeof waits === "string") return refuse(`working ${waits}`);
  if (waitingOn !== undefined && waits === undefined && !nonEmpty(waitingOn)) return refuse(`working waitingOn needs a string naming the background job or a list of the events to wait on, you wrote ${wrote(waitingOn)}`);
  const deadline = until === undefined ? undefined : parseUntil(until);
  if (typeof deadline === "string") return refuse(`working ${deadline}`);
  const named = waits === undefined && typeof waitingOn === "string" ? { waitingOn: waitingOn.trim() } : {};
  return accept({ kind: "working", reason, ...named, ...(waits === undefined ? {} : { waits }), ...(deadline === undefined ? {} : { until: deadline }) });
}

/**
 * The item of the escalation list a `needs-human` names (A11-257), as written: a string, or nothing. Whether the id is on the list is not the file's contract: the Stop hook refuses an off-list stop and the board marks
 * one, because the board also writes `needs-human` for its own failures. A value that is not a string is refused here. PURE.
 * @param object the fields the file wrote
 */
function escalationField(object: Record<string, unknown>): Readonly<{ escalation?: string }> | string {
  const { escalation } = object;
  if (escalation === undefined) return {};
  return nonEmpty(escalation) ? { escalation: escalation.trim() } : `needs-human escalation needs the id of an item of the escalation list, a string, you wrote ${wrote(escalation)}`;
}

/**
 * A `checked` or `needs-human`: a non-empty `reason` the file's contract names, beside the `edit` a kind may carry. PURE.
 * @param kind the kind the file named
 * @param object the fields the file wrote
 * @param outcome builds the outcome from the reason
 */
function withReason(kind: OutcomeKind, object: Record<string, unknown>, outcome: (reason: string) => CheckedOutcome): Checked {
  const { reason } = object;
  return nonEmpty(reason) ? accept(outcome(reason)) : refuse(`${kind} needs reason: a string, ${wroteInstead(object, "reason", REASON_KEYS)}`);
}

/**
 * A `ready-pr` or `draft-pr`: `prs` is a non-empty list of `{repo, url}`, each with text in both. A `pr` string that is a GitHub pull request address
 * is the near miss: accepted by the pool as one pull request, refused by the hook. PURE.
 * @param kind the kind the file named
 * @param object the fields the file wrote
 */
function pullRequests(kind: "ready-pr" | "draft-pr", object: Record<string, unknown>): Checked {
  const want = `${kind} needs prs: [{repo, url}]`;
  const { prs } = object;
  if (prs === undefined) return prFieldOutcome(kind, object, want);
  if (!Array.isArray(prs)) return refuse(`${want}, you wrote ${wrote(prs)}`);
  if (prs.length === 0) return refuse(`${want}, you wrote an empty list`);
  return pullsOfList(kind, object, prs);
}

/**
 * The outcome of a file that gives one `pr` address in place of `prs`: accepted as one pull request when it is a GitHub address, refused otherwise. PURE.
 * @param kind the kind the file named
 * @param object the fields the file wrote
 * @param want what the contract wants, to start a refusal with
 */
function prFieldOutcome(kind: "ready-pr" | "draft-pr", object: Record<string, unknown>, want: string): Checked {
  if (typeof object.pr !== "string") return refuse(`${want}, ${wroteInstead(object, "prs", PULL_KEYS)}`);
  const problem = `${want}, you wrote pr`;
  const match = PULL_URL.exec(object.pr);
  if (match === null) return refuse(`${problem}, which is not a GitHub pull request address`);
  return { ok: true, exact: false, outcome: pullOutcome(kind, [{ repo: match[1] ?? "", url: object.pr }], object), problem };
}

/**
 * The outcome of a file whose `prs` is a non-empty list: each item read in turn, the first one that is not `{repo, url}` refused. PURE.
 * @param kind the kind the file named
 * @param object the fields the file wrote
 * @param prs the list the file wrote as `prs`
 */
function pullsOfList(kind: "ready-pr" | "draft-pr", object: Record<string, unknown>, prs: readonly unknown[]): Checked {
  const pulls: PullRequest[] = [];
  for (const [index, item] of prs.entries()) {
    const refusal = pullInto(pulls, `${kind} prs[${index}]`, item);
    if (refusal !== undefined) return refuse(refusal);
  }
  return accept(pullOutcome(kind, pulls, object));
}

/**
 * Adds the pull request `item` of `prs` to `pulls`, or returns the words its refusal starts with: `at` names the item. PURE over `pulls`, which it fills.
 * @param pulls the pull requests read so far, which the item is added to
 * @param at the item's place in the file, for a refusal
 * @param item the item the file wrote
 */
function pullInto(pulls: PullRequest[], at: string, item: unknown): string | undefined {
  if (!isObject(item)) return `${at} needs {repo, url}, you wrote ${wrote(item)}`;
  const { repo, url } = item;
  if (!nonEmpty(repo)) return `${at} needs repo: a string, ${wroteInstead(item, "repo", ["repo", "url"])}`;
  if (!nonEmpty(url)) return `${at} needs url: a string, ${wroteInstead(item, "url", ["repo", "url"])}`;
  pulls.push({ repo, url });
  return undefined;
}

/**
 * The edit a worker proposed on its outcome, read once: the title and description it proposes and why, or why it is not one the board can apply
 * (A11-91): an object with a `why`, and a title or a description, or both. PURE.
 * @param edit the edit the worker wrote on its outcome, as read from the file
 */
export function readEdit(edit: unknown): ProposedEdit | string {
  if (!isObject(edit)) return "is not an object";
  const { title, description, why } = edit;
  if (typeof why !== "string" || why.trim() === "") return "has no why";
  const text = proposedTextOf(title, description);
  if (typeof text === "string") return text;
  return text.title === undefined && text.description === undefined ? "proposes neither a title nor a description" : { why, ...text };
}

/**
 * The title and description an edit proposes, each only when it is given, or why one of them is not one the board can apply. PURE.
 * @param title the title the edit wrote, or undefined
 * @param description the description the edit wrote, or undefined
 */
function proposedTextOf(title: unknown, description: unknown): { title?: string; description?: string } | string {
  const proposed: { title?: string; description?: string } = {};
  if (title !== undefined) {
    if (!fitsTitle(title)) return `proposes a title that is not one line of 1 to ${TITLE_CHARS} characters`;
    proposed.title = title;
  }
  if (description !== undefined) {
    if (!fitsDescription(description)) return `proposes a description of more than ${DESCRIPTION_CHARS.toLocaleString("en-US")} characters`;
    proposed.description = description;
  }
  return proposed;
}

/**
 * What a file with a `currentStep` that is no plan step's number is refused with: the number it wrote as written, or what else it wrote. PURE.
 * @param written the value the file wrote as its step
 */
function stepProblem(written: unknown): string {
  const wroteAs = typeof written === "number" || typeof written === "string" ? JSON.stringify(written) : wrote(written);
  return `${STEP_KEY} needs a whole number of 1 or more, the number of the plan step you are on, you wrote ${wroteAs}`;
}
