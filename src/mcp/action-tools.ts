// @ts-check
import { isParked } from "../ticket-mode/board-view/crashed-blockers.ts";
import { pullNumberOf } from "../ticket-mode/board-view/plan-steps/card-lines.ts";
import { pullLabel } from "../ticket-mode/board-view/pull-label.ts";
import { runStatus } from "../ticket-mode/board-view/pull-status-and-notes/status-and-holds.ts";
import type { ViewEntry } from "../ticket-mode/board-view/view-types-and-filters.ts";
import { openPulls } from "../ticket-mode/board-view/view-types-and-filters.ts";
import type { DecisionWritten } from "../ticket-mode/decisions/decision-route.types.ts";
import { QUESTION_TRIES } from "../ticket-mode/held-plans/held-plan-question.ts";
import { JUDGE_BOUNDS } from "../ticket-mode/narrowed-lines/narrowing-judge.ts";
import { queueToContinue } from "../ticket-mode/queue/queue-next-step.ts";
import type { QueuedChoice } from "../ticket-mode/queue/queue-rechoose.types.ts";
import type { RunAtAnswer } from "../ticket-mode/session-asks/session-answers.types.ts";
import type { ActionDependencies, ListedAsk, ModelAndEffort, NamedModelAndEffort, PausedBody, PauseWording, QueueAnswerChoices, RetryRead, RunActionSpec, TakeOff, ToolRun } from "./action-tools.types.ts";
import type { BoardClient } from "./board/board-client.types.ts";
import { entryOf, readAsks, readConfig, readEntry, readQueue } from "./board/board-reads.ts";
import type { QueueRead } from "./board/board-reads.types.ts";
import { oneLine } from "./cap.ts";
import { answerOrRefusal } from "./protocol.ts";
import type { Tool, ToolAnswer } from "./protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, KEY_SCHEMA, keyArgument, keysArgument, objectSchema, optionalFlag, optionalText, textArgument } from "./tool-arguments.ts";
import type { Arguments } from "./tool-arguments.types.ts";

const refused = (text: string): ToolAnswer => ({ text, isError: true });

/**
 * `pause(confirm)`: the board starts no new run while it holds.
 * @param dependencies the board the tools call
 */
const pauseBoard = (dependencies: ActionDependencies): Promise<ToolAnswer> => sendPaused(dependencies, { paused: true }, (queued) => `paused the board: it starts no new run; ${queued} queued`);

/**
 * Send the board's pause as `body` says, and answer `said` of how many runs are queued after it.
 * @param dependencies the board the tools call
 */
async function sendPaused(dependencies: ActionDependencies, body: PausedBody, said: PauseWording): Promise<ToolAnswer> {
  const queue = (await dependencies.board.send("/api/paused", body)) as QueueRead;
  return { text: said(queue.entries?.filter(({ phase }) => phase === "queued").length ?? 0) };
}

/**
 * `unpause()`: the board starts queued runs again.
 * @param dependencies the board the tools call
 */
const unpauseBoard = (dependencies: ActionDependencies): Promise<ToolAnswer> => sendPaused(dependencies, { paused: false }, (queued) => `unpaused the board: it starts queued runs again; ${queued} queued`);

/** MCP's hints for a tool that changes the board's state but stops and removes nothing. */
export const CHANGES = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
/** MCP's hints for a tool that stops or removes work, or types into a worker. */
export const DESTROYS = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;
const KEY_ONLY = objectSchema({ key: KEY_SCHEMA }, ["key"]);
const KEY_CONFIRM = objectSchema({ key: KEY_SCHEMA, confirm: CONFIRM_SCHEMA }, ["key", "confirm"]);
const REMOVE_INPUT = objectSchema({ key: KEY_SCHEMA, confirm: CONFIRM_SCHEMA, who: { type: "string", description: "the name the removal is recorded under; a person when left out" } }, ["key", "confirm"]);

const DISMISS_INPUT = objectSchema({ key: { type: "string", description: "a ticket's key, such as A11-467, or a new-ticket request's id" },
  requests: { type: "array", items: { type: "string" }, minItems: 1, description: "new-ticket request ids to dismiss together, instead of key" }, confirm: CONFIRM_SCHEMA }, ["confirm"]);

/** A new-ticket request's id: `w`, a time in base 36, and what tells a retry or a second one apart. A tracker's key can read so too, so the queue is asked. */
const REQUEST_ID = /^w[a-z0-9]{3,}(?:-[a-z0-9]+)*$/;

/** How long a Retry may take: the model's tries at a held plan (HEY-589), and a minute for the tracker. */
const RETRY_MS = QUESTION_TRIES * JUDGE_BOUNDS.timeoutMs + 60_000;

/** The plain run actions: the page's Retry, Respond and Approve. */
const RUN_ACTIONS = [
  { name: "retry", title: "Retry", done: "retried", description: "Start a run again from its ticket, as the card's Retry does: for a crashed, failed or handed-back run. A planning run that stopped at its plan has its workspace closed first, unless one of its worktrees holds a commit or a changed file. A plan the board held is checked again against the ticket's new Decisions: it is attached with no planner run, or a planner amends it, and the answer says which. The board refuses a run it cannot retry, and says why." },
  { name: "respond", title: "Respond", done: "started a round for", description: "Start a round on a finished run's pull requests now, as the card's Respond does: it answers their reviews, comments, conflicts and failing checks." },
  { name: "approve", title: "Approve", done: "approved", description: "Approve a run's draft pull requests, as the card's Approve does: the board marks them ready and sees them through their checks and review." },
] as const;

/**
 * The action tools, over `dependencies`.
 * @param dependencies the board the tools call
 * Each action calls the route the page's button calls, and a refusal is the route's own sentence, unchanged.
 */
export function actionTools(dependencies: ActionDependencies): Tool[] {
  return [...runTools(dependencies), ...removalAndBoardTools(dependencies)];
}

function runTools(dependencies: ActionDependencies): Tool[] {
  return [
    answerSessionAskTool(dependencies),
    queueTool(dependencies),
    ...RUN_ACTIONS.map(({ name, title, done, description }) => actionTool({ name, title, description, annotations: CHANGES, inputSchema: KEY_ONLY }, (toolArguments) => runAction(dependencies, { key: keyArgument(toolArguments), verb: name, done, ...(name === "retry" && { timeoutMs: RETRY_MS }) }))),
    stopTool(dependencies),
  ];
}

function removalAndBoardTools(dependencies: ActionDependencies): Tool[] {
  return [
    removeTool(dependencies),
    dismissTool(dependencies),
    closeTool(dependencies),
    pauseTool(dependencies),
    unpauseTool(dependencies),
    addDecisionTool(dependencies),
  ];
}

function answerSessionAskTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "answer_session_ask", title: "Answer a session ask", annotations: CHANGES,
    inputSchema: objectSchema({ key: KEY_SCHEMA, result: { type: "string", description: "what the session saw when it ran the ask" }, ask: { type: "string", description: "the ask field of the item in needs_attention with detail: true; needed only when the run has more than one" } }, ["key", "result"]),
    description: "Post the result of something only the person's session can do (a session ask needs_attention lists) back to the run waiting on it. The board refuses an ask the run is not waiting on." }, (toolArguments) => answerSessionAsk(dependencies, toolArguments));
}

function queueTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "queue", title: "Queue tickets", annotations: CHANGES,
    inputSchema: objectSchema({ keys: { type: "array", items: KEY_SCHEMA, minItems: 1 }, model: { type: "string", description: "the model; the person's saved choice when left out" },
      effort: { type: "string", description: "the effort; the person's saved choice when left out" }, plan: { type: "boolean", description: "plan unplanned tickets first, as the page does (default true)" } }, ["keys"]),
    description: "Queue tickets on the board as the page's Queue does, on the person's saved model and effort unless named. A ticket already on the board is queued again on the model and effort named (with neither named it keeps its own): a queued one changes now, a running one from its next round, "
      + "and the answer says which, from what the board recorded. A finished run whose partial pull requests merged and left a plan step has that step queued, and one with none left is not queued, and the answer says why. The board refuses a ticket another instance holds, and says why." }, (toolArguments) => queueTickets(dependencies, toolArguments));
}

function stopTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "stop", title: "Stop a run", annotations: DESTROYS, inputSchema: KEY_CONFIRM,
    description: "Stop a run that is under way, as the card's Stop does. Needs confirm: true." }, async (toolArguments) => {
    const key = keyArgument(toolArguments);
    return confirmRefusal(toolArguments, `stopping ${key}`) ?? runAction(dependencies, { key, verb: "stop", done: "stopped" });
  });
}

function removeTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "remove", title: "Remove a run", annotations: DESTROYS, inputSchema: REMOVE_INPUT,
    description: "Take a queued run off the queue, as the card's Remove does. The board refuses a run that is not queued, and says why: a finished run is dismissed, and a running one is stopped. Needs confirm: true, and is refused while the ticket has an open pull request. The operator run does not queue a removed ticket again until a person queues it." }, (toolArguments) => remove(dependencies, toolArguments));
}

function dismissTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "dismiss", title: "Dismiss a finished run", annotations: DESTROYS, inputSchema: DISMISS_INPUT,
    description: "Take a finished run off the board, as the card's Dismiss does: its ticket is put back where the board found it and a parked workspace is closed; the ticket, branch and pull requests stay. "
      + "key takes a ticket's key or a new-ticket request's id, and requests a list of request ids, to clear request-failed items. Needs confirm: true, and is refused while the ticket has an open pull request." }, (toolArguments) => dismiss(dependencies, toolArguments));
}

function closeTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "close", title: "Close a parked run", annotations: DESTROYS, inputSchema: KEY_CONFIRM,
    description: "Close the workspace a finished run still holds, as the card's Close does: the run, its outcome and its worktrees stay, and the pane's last screen is gone. Use it when `retry` is refused because the run still holds its workspace; `retry` closes the workspace of a run that stopped at its plan by itself. "
      + "Needs confirm: true." }, (toolArguments) => close(dependencies, toolArguments));
}

function pauseTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "pause", title: "Pause the board", annotations: DESTROYS, inputSchema: objectSchema({ confirm: CONFIRM_SCHEMA }, ["confirm"]),
    description: "Pause the board: it starts no new run until unpaused; runs under way go on. Needs confirm: true." }, async (toolArguments) => confirmRefusal(toolArguments, "pausing the board") ?? pauseBoard(dependencies));
}

function unpauseTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "unpause", title: "Unpause the board", annotations: CHANGES, inputSchema: objectSchema({}),
    description: "Unpause the board: it starts queued runs again." }, () => unpauseBoard(dependencies));
}

function addDecisionTool(dependencies: ActionDependencies): Tool {
  return actionTool({ name: "add_decision", title: "Record a decision", annotations: CHANGES,
    inputSchema: objectSchema({ key: KEY_SCHEMA, text: { type: "string", description: "the person's decision, as they gave it (at most 4000 characters)" },
      who: { type: "string", description: "the name the entry is headed with; the tracker's name for the key's person when left out" } }, ["key", "text"]),
    description: "Append a person's decision to the ticket's Decisions section through the board's tracker, so it is recorded in the ticket before anything acts on it. Needs no run on the board; "
      + "a run whose pull requests are open is started on a round that answers it. Then retry or respond to act on it. A run with a merged plan step keeps its plan when only a decision is added and starts its next step on it; "
      + "start the text with `Re-plan` (such as `Re-plan: drop step 3`) to have the plan written again." }, (toolArguments) => addDecision(dependencies, toolArguments));
}

/**
 * An action whose every failure is the board's own sentence, answered as a refusal.
 * @param spec the tool's name, title, hints, description and input schema
 * @param run what the call does with its arguments
 */
export function actionTool(spec: Omit<Tool, "call">, run: ToolRun): Tool {
  return { ...spec, call: (toolArguments) => answerOrRefusal(() => run(toolArguments)) };
}

/**
 * `add_decision(key, text, who?)`: append a person's decision to the ticket's Decisions through the board's tracker, so it is recorded in the ticket first; the same decision twice in a row is written once.
 * @param dependencies the board the tools call
 * @param toolArguments the call's arguments
 */
async function addDecision(dependencies: ActionDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(toolArguments);
  const text = textArgument(toolArguments, "text");
  const who = optionalText(toolArguments, "who");
  const written = (await dependencies.board.send(`/api/queue/${encodeURIComponent(key)}/decision`, { text, ...(who !== undefined && { who }) }, { accepts: true })) as Partial<DecisionWritten>;
  const under = written.heading === undefined ? "" : ` under "${written.heading}"`;
  return { text: written.added === false ? `${key}'s Decisions already end with that decision${under}: nothing was written again` : `recorded the decision in ${key}'s Decisions${under}` };
}

/**
 * A run action the page's button sends: `POST /api/queue/<key>/<verb>`, answered with the run's phase after it.
 * @param dependencies the board the tools call
 * @param spec the run's action
 * @param spec.key the ticket's key of the run
 * @param spec.verb the route's verb, such as stop or retry
 * @param spec.done the words the answer starts with
 */
async function runAction(dependencies: ActionDependencies, spec: RunActionSpec): Promise<ToolAnswer> {
  const { key, verb, done, timeoutMs } = spec;
  const queue = await dependencies.board.send(`/api/queue/${encodeURIComponent(key)}/${verb}`, {}, ...(timeoutMs === undefined ? [] : [{ timeoutMs }]));
  return { text: `${done} ${key}${heldPlanWords(queue)}${phaseAfter(queue, key)}` };
}

/** What a retry did with a held plan, as the board's answer `queue` says it (HEY-589), or nothing for an answer with none. PURE. */
function heldPlanWords(queue: unknown): string {
  const retried = (queue as RetryRead | null)?.retried;
  if (retried === undefined) return "";
  return retried.path === "attached" ? ": its held plan was accepted and is attached, with no planner run" : `: a planner amends its held plan, because ${retried.why}`;
}

/**
 * The run of `key` as a queue answer has it after an action: its phase and the card's status, or that it left the board. PURE.
 * @param queue the board's queue answer, as the route returned it
 */
export function phaseAfter(queue: unknown, key: string): string {
  const read = queue as QueueRead | null;
  if (read === null || !Array.isArray(read?.entries)) return "";
  const entry = entryOf(read, key);
  return entry === undefined ? `; ${key} is no longer on the board` : `; ${key} is now ${entry.phase} (${runStatus(entry, read.entries)})`;
}

/**
 * `remove(key, confirm)`: take a queued run off the queue; refused while its ticket has an open pull request, which remove would leave with no run to answer it.
 * @param dependencies the board the tools call
 * @param toolArguments the call's arguments
 */
async function remove(dependencies: ActionDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(toolArguments);
  const unconfirmed = confirmRefusal(toolArguments, `removing ${key}`);
  if (unconfirmed !== null) return unconfirmed;
  const who = optionalText(toolArguments, "who");
  const { entry } = await readEntry(dependencies.board, key);
  const open = openPullRefusal(entry, "removing", "close or merge it first, or stop the run");
  return open ?? takenOff(dependencies, entry, { verb: "remove", ...(who !== undefined && { body: { who } }) });
}

/** The refusal for taking `entry`'s run off the board while its ticket has an open pull request, which the run is the board's way to answer (`doing` is what was asked, `instead` what to do first); null when it has none. PURE. */
function openPullRefusal(entry: ViewEntry, doing: string, instead: string): ToolAnswer | null {
  const open = openPulls(entry);
  if (open.length === 0) return null;
  return refused(`refused: ${entry.ticket.key} has an open pull request (${open.map(({ url }) => pullLabel(url)).join(", ")}), and ${doing} the run would leave it with nothing to answer it: ${instead}`);
}

/**
 * `dismiss(key, confirm)`: take a finished run off the board, as the card's Dismiss does; refused while its ticket has an open pull request, which the run is the board's way to answer, and for a run that is not finished.
 *
 * @param dependencies the board
 * @param toolArguments the call's arguments
 */
async function dismiss(dependencies: ActionDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const requests = await requestIds(dependencies, toolArguments);
  if (requests !== null) return dismissRequests(dependencies, toolArguments, requests);
  const key = keyArgument(toolArguments);
  const unconfirmed = confirmRefusal(toolArguments, `dismissing ${key}`);
  if (unconfirmed !== null) return unconfirmed;
  const { entry } = await readEntry(dependencies.board, key);
  const open = openPullRefusal(entry, "dismissing", "close or merge it first");
  if (open !== null) return open;
  if (entry.phase !== "finished") return refused(`refused: ${key} is ${entry.phase}, not finished: use remove for a queued run, or stop a running one first`);
  return takenOff(dependencies, entry, { verb: "dismiss" });
}

/**
 * The new-ticket request ids `dismiss` was given, or null when it names a ticket: a `key` that reads as a request id is one only when the queue holds no ticket by it, since a tracker's key may read so too. THROWS for a
 * `requests` that is not a list of ids, or one given beside `key`.
 * @param dependencies the board
 * @param toolArguments the call's arguments
 * @param toolArguments.key the ticket's key or one request's id
 * @param toolArguments.requests the requests' ids
 */
async function requestIds(dependencies: ActionDependencies, { key, requests }: Arguments): Promise<readonly string[] | null> {
  if (requests === undefined) return keyAsRequest(dependencies, key);
  if (key !== undefined) throw new Error("give key or requests, not both");
  if (!Array.isArray(requests) || requests.length === 0 || !requests.every((id): id is string => typeof id === "string" && /^[A-Za-z0-9_-]+$/.test(id))) throw new Error("requests must be a list of new-ticket request ids");
  return [...new Set(requests)];
}

/**
 * The `key` as a new-ticket request's id, when it reads as one and the queue holds no ticket by it; null otherwise.
 * @param dependencies the board
 * @param key the `key` argument
 */
async function keyAsRequest(dependencies: ActionDependencies, key: unknown): Promise<readonly string[] | null> {
  if (typeof key !== "string" || !REQUEST_ID.test(key)) return null;
  return isListedBy(await readQueue(dependencies.board), key) ? null : [key];
}

/** Whether `queue` holds a ticket by `key`. PURE. */
const isListedBy = (queue: QueueRead, key: string): boolean => queue.entries.some(({ ticket }) => ticket.key === key);

/**
 * Dismiss each of the new-ticket requests, and say which went and why each other did not, in the board's own words.
 * @param dependencies the board
 * @param toolArguments the call's arguments
 * @param ids the requests' ids
 */
async function dismissRequests(dependencies: ActionDependencies, toolArguments: Arguments, ids: readonly string[]): Promise<ToolAnswer> {
  const unconfirmed = confirmRefusal(toolArguments, `dismissing ${ids.join(", ")}`);
  if (unconfirmed !== null) return unconfirmed;
  const failures: (string | null)[] = [];
  for (const id of ids) failures.push(await dismissalFailure(dependencies, id));
  return dismissedAnswer(ids.filter((_, index) => failures[index] === null), failures.filter((failure): failure is string => failure !== null));
}

/**
 * Null when the board dismissed the request, else its id with the board's words.
 * @param dependencies the board
 * @param id the request's id
 */
async function dismissalFailure(dependencies: ActionDependencies, id: string): Promise<string | null> {
  try {
    await dependencies.board.send(`/api/writer/${encodeURIComponent(id)}/dismiss`, {});
    return null;
  } catch (error) {
    return `${id}: ${(error as Error).message}`;
  }
}

/**
 * What `dismiss` says of the requests that went and those that did not. PURE.
 * @param gone the ids dismissed
 * @param kept each other with why
 */
function dismissedAnswer(gone: readonly string[], kept: readonly string[]): ToolAnswer {
  const text = [...(gone.length === 0 ? [] : [`dismissed ${gone.join(", ")}`]), ...(kept.length === 0 ? [] : [`not dismissed: ${kept.join("; ")}`])].join(". ");
  return kept.length === 0 ? { text } : refused(text);
}

/** What each verb that takes a run off the board says once the board's answer no longer holds the run. */
const TAKEN_OFF: Readonly<Record<TakeOff["verb"], string>> = { remove: "removed", dismiss: "dismissed" };

/** Whether the board's answer shows the run `before` taken off, given the run `left` under its key in that answer (undefined when none): it is gone, or it was queued and is not any more (the finished run a talk session replaced comes back under its key). PURE. */
const isTakenOff = (before: ViewEntry, left: ViewEntry | undefined): boolean => left === undefined || (before.phase === "queued" && left.phase !== "queued");

/**
 * Post `verb` for the run `before`, and say it is done only when the board's answer shows it: the run is gone, or it was queued and is not any more (Remove of a queued talk session puts back the finished run it replaced under the same key). A board that answers 200 over a run it left as it was is refused in its own words, never reported as done (HEY-107).
 *
 * @param dependencies the board
 * @param before the run as the tool read it before posting
 * @param spec what is posted
 * @param spec.verb the route's verb, `remove` or `dismiss`
 * @param spec.body the body it is posted with, empty when left out
 */
async function takenOff(dependencies: ActionDependencies, before: ViewEntry, { verb, body = {} }: TakeOff): Promise<ToolAnswer> {
  const key = before.ticket.key;
  const answer = await dependencies.board.send(`/api/queue/${encodeURIComponent(key)}/${verb}`, body) as QueueRead | null;
  const entries = Array.isArray(answer?.entries) ? answer.entries : [];
  const left = entries.find((entry) => entry.ticket.key === key);
  if (isTakenOff(before, left)) return { text: `${TAKEN_OFF[verb]} ${key}${phaseAfter(answer, key)}` };
  return refused(`refused: ${key} is still on the board, ${left.phase} (${runStatus(left, entries)}): the board did not ${verb} it`);
}

/**
 * `close(key, confirm)`: close the workspace of a parked run; refused for any other run, which the board's route would answer as done with nothing closed.
 *
 * @param dependencies the board
 * @param toolArguments the call's arguments
 */
async function close(dependencies: ActionDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(toolArguments);
  const unconfirmed = confirmRefusal(toolArguments, `closing ${key}'s workspace`);
  if (unconfirmed !== null) return unconfirmed;
  const { entry } = await readEntry(dependencies.board, key);
  const queue = queueToContinue(entry);
  if (!isParked(entry)) return refused(`refused: ${key} holds no finished run's workspace to close: its run is ${entry.phase}${entry.workspace === undefined ? ", with no workspace" : ""}${queue === null ? "" : `; ${queue}`}`);
  return runAction(dependencies, { key, verb: "close", done: "closed the workspace of" });
}

/**
 * `queue(keys, model?, effort?, plan?)`: queue tickets as the page's Queue does, on the person's saved choice unless named; a ticket already on the board is queued again on it, unless neither is named: the saved choice is for new tickets, and one already there keeps its own (A11-543).
 * @param dependencies the board the tools call
 * @param toolArguments the call's arguments
 */
async function queueTickets(dependencies: ActionDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const keys = keysArgument(toolArguments);
  const named = { model: optionalText(toolArguments, "model"), effort: optionalText(toolArguments, "effort") };
  const choice = await choiceFor(dependencies, named);
  const plan = optionalFlag(toolArguments, "plan") ?? true;
  const isKeepExisting = named.model === undefined && named.effort === undefined;
  const queue = await dependencies.board.send("/api/queue", { keys, model: choice.model, effort: choice.effort, plan, ...(isKeepExisting && { keepExisting: isKeepExisting }) }, { accepts: true });
  const choices = queuedChoices(queue);
  if (choices === null) return { text: `the board did not say what it recorded for ${keys.join(", ")}; read ticket(<key>, detail) to check${keys.map((key) => phaseAfter(queue, key)).join("")}` };
  return { text: `${queuedWords(choices, plan ? ", planned first where unplanned" : "", queue)}${choices.map(({ key }) => phaseAfter(queue, key)).join("")}` };
}

/** What the board's `answer` to a queue says it recorded for each key, or null when it says none (an older board): the tool's answer is read from it, never filled in from the request. PURE. */
function queuedChoices(answer: unknown): readonly QueuedChoice[] | null {
  const choices = (answer as QueueAnswerChoices | undefined)?.choices;
  return Array.isArray(choices) && choices.length > 0 ? (choices as readonly QueuedChoice[]) : null;
}

/** The sentences for `choices`, as the board recorded them: the keys it added together (each group ends with `plannedNote`), then one for each key already on the board, which says whether its model changed, changes from its next round, stayed, or, for a finished run, which step it queued or why it queued none. `answer` is the board's queue, which says each run's phase. PURE. */
function queuedWords(choices: readonly QueuedChoice[], plannedNote: string, answer: unknown): string {
  const said = (each: QueuedChoice): string => `${each.model} at ${each.effort} effort`;
  const added = choices.filter(({ outcome }) => outcome === "queued");
  const groups = [...new Set(added.map(said))].map((words) => `queued ${added.filter((each) => said(each) === words).map(({ key }) => key).join(", ")} on ${words}${plannedNote}`);
  return [...groups, ...choices.flatMap((each) => queuedAgainWords(each, phaseOf(answer, each.key)))].join("; ");
}

/** The phase of `key`'s run in the board's queue `answer`, or undefined when the answer does not hold it. PURE. */
function phaseOf(answer: unknown, key: string): string | undefined {
  const read = answer as QueueRead | null;
  return Array.isArray(read?.entries) ? entryOf(read, key)?.phase : undefined;
}

/**
 * The model and effort a run was on before the request, or nothing when the run was not on one. PURE.
 * @param from the run's choice before the request
 */
const previousRunWords = (from: QueuedChoice["from"]): string => (from === undefined ? "" : `${from.model} at ${from.effort} effort`);

/** The sentence for one key that was already on the board, or none for a key `choice` says was added. `phase` is its run's phase after the request: "already queued" is said only of a run that is queued (HEY-106). PURE. */
function queuedAgainWords(choice: QueuedChoice, phase = "queued"): string[] {
  const { key, outcome, model, effort, from, step, why = "its run is finished; queue starts no finished run", remains } = choice;
  const was = previousRunWords(from);
  if (outcome === "changed") return [`${key} was queued on ${was}; now ${model} at ${effort}`];
  if (outcome === "next-round") return [`${key}'s current round is on ${was}; ${model} at ${effort} applies from its next round`];
  if (outcome === "next-step" && step === undefined && remains !== undefined) return [`${key}: ${remainsQueuedWords(choice)}`];
  if (outcome === "next-step") return [`${key}: ${step === undefined ? "the step that remains" : `step ${step.step} of ${step.of}`} queued on ${model} at ${effort} effort`];
  if (outcome === "finished") return [`${key} is finished, not queued: ${why}`];
  if (outcome !== "unchanged") return [];
  return [`${key} is already ${phase} on ${model} at ${effort} effort; nothing changed`];
}

/** What the run `choice` queued for what remains of a merged partial run says, with no step to name (HEY-225): the model and effort, the pull requests that merged, and the words of what remains. PURE. */
function remainsQueuedWords(choice: QueuedChoice): string {
  const { model, effort, merged = [], remains } = choice;
  return `what remains queued on ${model} at ${effort} effort${merged.length === 0 ? "" : ` (after ${merged.map(pullNumberOf).join(", ")})`}: ${remains}`;
}

/**
 * The model and effort to queue on: each as named, else the person's saved choice, which is read only when one is not named.
 * @param dependencies the board the tools call
 * @param named the model and effort the call names, each if given
 */
async function choiceFor(dependencies: ActionDependencies, named: NamedModelAndEffort): Promise<ModelAndEffort> {
  if (named.model !== undefined && named.effort !== undefined) return { model: named.model, effort: named.effort };
  const { choice: saved } = await readConfig(dependencies.board);
  return { model: named.model ?? saved.model, effort: named.effort ?? saved.effort };
}

/**
 * `answer_session_ask(key, result, ask?)`: post what the session saw for the run's ask; the ask defaults to the one the board lists for the key.
 * @param dependencies the board the tools call
 * @param toolArguments the call's arguments
 */
async function answerSessionAsk(dependencies: ActionDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(toolArguments);
  const result = textArgument(toolArguments, "result");
  const named = optionalText(toolArguments, "ask");
  const chosen = named === undefined ? await onlyListedAsk(dependencies.board, key) : { ask: named };
  if ("text" in chosen) return chosen;
  const { ask, run } = (await dependencies.board.send(`/api/session-asks/${encodeURIComponent(key)}/answer`, { ask: chosen.ask, result })) as ListedAsk;
  return { text: `answered ${key}'s session ask "${oneLine(ask, 120)}": ${run === undefined ? "the board wakes the run with the result" : RUN_AT_ANSWER[run]}` };
}

/** What the answer's reply says of the run, by the board's `run`. A board older than HEY-405 sends none. */
const RUN_AT_ANSWER: Readonly<Record<RunAtAnswer, string>> = {
  waiting: "the run is waiting now, and the board wakes it with the result",
  "at-work": "the run is at work now, so the board tells it the result with its next wake after it stops",
  told: "the run was already told this result",
};

/** The one session ask the board lists for `key`, or the refusal when `board` lists none or several. */
async function onlyListedAsk(board: BoardClient, key: string): Promise<ListedAsk | ToolAnswer> {
  const { asks } = await readAsks(board);
  const listed = asks.filter((each) => each.key === key);
  if (listed.length === 0) return refused(`refused: the board lists no session ask for ${key}: needs_attention lists the open ones`);
  if (listed.length > 1) return refused(`refused: ${key} has ${listed.length} session asks, so name the one you answer as ask: ${listed.map((each) => JSON.stringify(each.ask)).join(" or ")}`);
  return { ask: listed[0].ask };
}
