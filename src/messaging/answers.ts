/**
 * ANSWERS (a11ign/a11ign#2908, decision 2(c)): A BUTTON PRESS OR A REPLY RESOLVES A REQUEST ON ITS OWN ROW. The function that writes a
 * chairman-attributed row comment, so it is the one `isAccepted` (./inbound.ts) exists for.
 *
 * WHAT ONE ANSWER WRITES, IN THIS ORDER, and the order is the design: (1) a row comment carrying the provenance line, (2) `needs:chairman`
 * removed (taking the label off IS the act of answering), (3) `answer:ceo` set so `ceo` is woken with the answer as data. **The label
 * steps are last so a failed comment leaves the row still asking**, never answered-and-silent.
 *
 * **THE LEDGER IS THE MEMORY, AS IN THE CORE AND THE INBOUND.** Each completed step is a ledger line (`direction: "answer"`), so:
 *   * the same press twice writes once, and a button pressed after the row was answered gets "already answered", not a second comment;
 *   * a failure BETWEEN steps is resumed by the next press, which does only the steps the ledger lacks. Without that, a failure after (2)
 *     leaves a row with neither label, and the next press would see "label gone" and write nothing: answered, silent, and nobody woken.
 * The lines carry NO `key` field, so the fold in ledger.ts (which skips lines without a string `key`) never mistakes one for a
 * notification, and no text of the chairman's: ids, a step, the option id.
 *
 * **WHICH ROW: THE LEDGER, NEVER THE MESSAGE.** The bot message the press sits under (or the reply points at) is looked up among the
 * ledger's SENT lines, and only a `request:` key is an answerable thing. A chat message cannot name a row of its own choosing, and a
 * button's data is only an option id, checked against the options the row's brief offers NOW.
 *
 * **A PRESS ANSWERS THE MESSAGE IT SITS UNDER.** If a row is re-asked, a press on the OLD message is "already answered" (its steps are
 * done), not an answer to the new ask. A reply to the CLEARED or a reminder message of a request that is asking again does answer the
 * new ask: those messages name the row, and the row is what is asking.
 *
 * **THE BUTTONS, AND WHAT EACH ONE MEANS (a11ign/a11ign#3423).** The vocabulary is closed and `inbound.ts`'s (an unknown `callback_data` never reaches
 * here); the meaning is this module's, and it is routed by the ledger-known message the press sits under, never by the data:
 *   * an option id, `approve` or `done` RESOLVES the request: the three writes above, unchanged. (`done` outside a walk-through is the answers path;
 *     the walk-through's step advance is C2's and is not here.)
 *   * `later` SNOOZES the request's reminders for 24 hours: one ledger line, the label stays, so it is NOT an answer (`snoozedUntil` is what the watcher reads).
 *   * `explain` and `stuck` each send the LIAISON one order, through a port (`orders`): this module queues nothing itself, and the one file that may queue is `converse.ts`.
 *     When the liaison's queue refuses, `converse.ts` queues it for `ceo` (the chairman's order, a11ign/a11ign#3538) and the press is told so in plain words (`told`); when neither
 *     takes it the press is told nothing was sent. **The chairman never reads a queue's refusal or an error's text here:** they go to the ledger (`error`), which is where they are kept.
 *   * `forme` ("Do it for me") writes ONE ledger line, `{direction: "answer", step: FORME_STEP, via: "button", messageRef}`, which is the chairman's OK as `chairman:queue add` verifies it
 *     (`verifyApproval`, ./session-queue.ts). It is NOT an answer: the label stays and `ceo` is not woken, because a press asks for a thing to be done and the request is still asking. The ASK itself is
 *     still the liaison's `chairman:queue add`. The press is told, in plain words, that it is queued for his session, and never what the queue holds. A second press on the same message writes nothing.
 * A press on a message whose request is answered (or no longer asking) is told so, and its keyboard is taken off (`clearKeyboard`): a second press cannot happen.
 *
 * **A REQUEST WHOSE BRIEF HAS A `Steps:` LIST IS WALKED (a11ign/a11ign#3425), AND ITS PRESSES GO TO `walk.ts`.** `done` there is not the answer: it reads the step's `Verify:` and moves the walk on, and only
 * the last verified step makes the three writes above. `stuck` orders the liaison ONCE PER STEP (not once per message, since a step that was not seen is sent again under a new one), `later` and `explain`
 * are as they are, and a TYPED REPLY under a walk is conversation and never the answer (it goes to the liaison, B3): a sentence must not finish a procedure. Without a `readers` to verify with, a
 * procedure is refused and nothing is written, because a Done that resolved the request unread would be the echo the walk exists to prevent.
 *
 * WHAT THIS DOES NOT DO: send anything. It returns what the caller (the listener) must send, as `inbound.handle` does, and it is handed
 * a GitHub writer rather than reaching for `gh`. THE REPLY TARGET IS IN THE BRANDED VALUE (`replyToMessageId`, minted by `inbound.ts`), so
 * there is no unbranded input: it can only choose WHICH ledger-known request the chairman's verified text lands on, never widen what a
 * verified answer may do.
 *
 * **THE CHAIRMAN'S TEXT IS QUOTED, NEVER PASTED.** Row comments are read by line-anchored parsers (`Not-before:`, `Acceptance:`) and by a
 * regex for the `chairman-options` HTML comment, so a reply is written as a blockquote with its HTML comment markers escaped.
 */

import type { Readers } from "./placeholders.ts";
import type { Walk } from "./sources/requests.types.ts";
import type { WalkReply } from "./watch/walk.types.ts";
import { PROVENANCE } from "./answers/answer-provenance.ts";
import { RECIPIENT } from "./converse.ts";
import { isAccepted, parseButtonData } from "./inbound.ts";
import { describeError, STATUS } from "./ledger/ledger.ts";
import { FORME_STEP } from "./session-queue.ts";
import { latestBrief, NEEDS_CHAIRMAN, parseChairmanOptions, parseRequestKey, readWalk } from "./sources/requests.ts";
import { createWalk, stepMessageOf, stepOf, walkProgress } from "./watch/walk.ts";
import { ACTION_LABELS, buttonsOf, RESOLVING, SIDE_ACTIONS } from "./answers/keyboards.ts";
import { answerComment, askOf, FORME_ALREADY, FORME_QUEUED, ORDER_LOST, quoted } from "./answers/answer-texts.ts";

export { ACTION_LABELS, buttonData, requestActions, walkActions } from "./answers/keyboards.ts";
export { answerComment } from "./answers/answer-texts.ts";

/** The three writes, in the order they are made. Pinned by the test: the label steps are last. */
export const STEPS = Object.freeze(["comment", "remove-label", "set-answer"]);

const ANSWER_DIRECTION = "answer";
/** How long `later` holds a request's reminders back. */
export const SNOOZE_MS = 24 * 60 * 60 * 1000;
export { PROVENANCE };

export type RowRef = { repo: string; number: number };
/**
 * What answers need of GitHub. `readRow` is read fresh for every answer (never remembered); `removeLabel` must resolve
 * when the label is already absent, because a resumed answer may repeat it.
 */
export type GithubWriter = {
  readRow: (row: RowRef) => Promise<{ state: string; labels: string[]; comments: { body: string; createdAt: string; authorAssociation?: string }[] }>;
  comment: (row: RowRef, body: string) => Promise<void>;
  removeLabel: (row: RowRef, label: string) => Promise<void>;
  addLabel: (row: RowRef, label: string) => Promise<void>;
};

/**
 * The one thing a press may ask the organisation for: an order to the liaison. `converse.ts` is the only module that queues, so it builds this.
 * `say` is the queue's own words, for the LEDGER only; `taker` is who holds the order (the fallback when the liaison's queue refused) and `told` is what the chairman is told when it
 * went to the fallback.
 */
export type Orders = {
  liaison: (order: { text: string; messageRef: string }) => Promise<{ queued: boolean; say: string; handoff: string | null; taker?: string | null; told?: string | null }>;
};

/**
 * `clearKeyboard` is the bot message whose keyboard the caller takes off, or null: set when the message can no longer be answered, so a second press cannot happen. `actions` are the buttons the
 * reply's own message carries (a walk's next step), and `recordSent` is called with that message's ref once it is sent, so the ledger knows what a press under it is about.
 */
export type Answered = { action: "not-an-answer" }
  | { action: "reply"; reason: string; request: string | null; text: string; chatId: number; callbackQueryId: string | null; clearKeyboard: string | null;
      actions?: { label: string; data: string }[]; recordSent?: (messageRef: string) => void };

/** The ledger the presses read and write, as `createAnswers` is handed it. */
type AnswerLedger = { append: (entry: Record<string, unknown>) => Record<string, any>; read: () => Record<string, any>[]; };
type Chairman = { userId: number; chatId: number; };
type AnswersSetup = {
  ledger: AnswerLedger; github: GithubWriter; chairman: Chairman; answerLabel: string; now: () => number; orders?: Orders;
  readers?: Readers;
};
type Walks = ReturnType<typeof createWalk>;
/** What the presses share with `createAnswers`: the ledger, GitHub, the clock, the liaison's port, and the walk reader when there is one. */
type PressDeps = {
  ledger: AnswerLedger; github: GithubWriter; answerLabel: string; now: () => number; orders: Orders | undefined;
  walks: Walks | undefined;
};
type Press = { accepted: Readonly<Record<string, any>>; request: string; ref: string; name: string; lines: Record<string, any>[]; sent: Record<string, any> };
type WalkPress = Press & { walk: Walk; row: RowRef; done: Set<string>; };
type OrderPress = Press & { step: "explain" | "stuck"; walkStep?: number; stepCount?: number; };
type Writing = { row: RowRef; request: string; ref: string; done: Set<string>; option: { id: string; label: string; } | null; text: string | null; };
type GatedRow = Awaited<ReturnType<GithubWriter["readRow"]>>;
type GatedPress = { accepted: Readonly<Record<string, any>>; request: string; progress: { done: Set<string>; option: string | null; }; parsed: RowRef; name: string; ref: string; lines: Record<string, any>[]; sent: Record<string, any>; };
type RowFacts = { state: string; labels: string[]; };
type ReplyFields = { accepted: Readonly<Record<string, any>>; reason: string; request: string | null; text: string; clearKeyboard?: string | null; };

const refOf = (id: number | null): string | null => (Number.isSafeInteger(id) ? String(id) : null);

/**
 * `readers` are the checked-facts reads a walk's `Verify:` runs through; without them a procedure request is refused. `orders` is what `explain` and `stuck` ask the liaison through; without it those presses are told there is nobody to ask, and nothing is queued.
 *   `answerLabel` is the label that wakes `ceo` with the answer (the vocabulary's answer prefix + `ceo`). It is an INPUT, not a literal here,
 *   because the messaging modules are leaves that do not read the tool's vocabulary and `project-vocabulary.test.ts` refuses a copy in code.
 * Refuses ids that are not integers now, rather than at the first answer: `isAccepted` throws for them. Two presses of one button are one at a time, so that
 * neither reads "nothing done yet". `accepted` is what `createInbound(...).handle` minted for THIS chairman; anything else is refused.
 * @param setup the ledger, GitHub, the chairman's ids, the answer label, the clock, the liaison's port and the readers
 * @throws {TypeError} for a value `inbound.ts` did not mint for this chairman
 */
export function createAnswers(setup: AnswersSetup) {
  checkAnswersSetup(setup);
  return { answer: queuedAnswer(pressDepsOf(setup), setup.chairman) };
}

function checkAnswersSetup({ chairman, answerLabel }: AnswersSetup): void {
  isAccepted(null, chairman);
  if (typeof answerLabel !== "string" || answerLabel === "") throw new TypeError("createAnswers needs the answerLabel to set (a non-empty string)");
}

function pressDepsOf({ ledger, github, answerLabel, now, orders, readers }: AnswersSetup): PressDeps {
  const walks = readers === undefined ? undefined : createWalk({ ledger, readers, now });
  return { ledger, github, answerLabel, now, orders, walks };
}

function queuedAnswer(deps: PressDeps, chairman: Chairman): (accepted: unknown) => Promise<Answered> {
  let queue = Promise.resolve();
  return (accepted: unknown) => {
    refuseUnlessAccepted(accepted, chairman);
    const value = accepted as Readonly<Record<string, any>>;
    const run = queue.then(() => resolve(deps, value));
    queue = run.then(() => undefined, () => undefined);
    return run;
  };
}

function refuseUnlessAccepted(accepted: unknown, chairman: Chairman): void {
  if (!isAccepted(accepted, chairman)) throw new TypeError("only a value minted by createInbound for this chairman may write to a row");
}

async function resolve(deps: PressDeps, accepted: Readonly<Record<string, any>>): Promise<Answered> {
  const isButton = accepted.kind === "button";
  const lines = deps.ledger.read();
  const target = targetOf(lines, accepted);
  if (target === null) return isButton ? reply({ accepted, reason: "unknown-message", request: null, text: "That message is not a request I can resolve. Nothing was written." }) : { action: "not-an-answer" };
  return pressOn(deps, { accepted, isButton, lines, ref: target.ref, sent: target.sent });
}

/**
 * The SENT line of the message a press sits under, or of the message a reply points at, when it is a request's or a walk step's. A reply to something that
 * is not a request is conversation (row 10); a button under something that is not one is the chairman's to be told.
 * @param lines the ledger's lines
 * @param accepted the value `createInbound` minted
 */
function targetOf(lines: Record<string, any>[], accepted: Readonly<Record<string, any>>) {
  const ref = refOf(accepted.kind === "button" ? accepted.messageId : accepted.replyToMessageId);
  const sent = ref === null ? null : sentRequest(lines, ref) ?? stepMessageOf(lines, ref);
  return sent === null || ref === null ? null : { ref, sent };
}

async function pressOn(deps: PressDeps, { accepted, isButton, lines, ref, sent }: { accepted: Readonly<Record<string, any>>; isButton: boolean; lines: Record<string, any>[]; ref: string; sent: Record<string, any>; }): Promise<Answered> {
  const request = sent.key;
  const progress = progressOn(lines, request, ref);
  const parsed = parseRequestKey(request) as RowRef;
  const name = `${parsed.repo}#${parsed.number}`;
  const gated = await gatedRead(deps, { accepted, request, progress, parsed, name, ref, lines, sent });
  if ("action" in gated) return gated;
  return pressAndCarry(deps, { accepted, isButton, started: gated.started, progress, current: gated.current, request, ref, name, parsed, lines, sent });
}

/**
 * The row as it is NOW, read fresh, unless the press is answered already or the row is no longer asking. A started answer is finished whether or not the label is
 * still there: the label is what its second step removed.
 * @param deps the presses' shared dependencies
 * @param press the press, its request and the row it names
 */
async function gatedRead(deps: PressDeps, press: GatedPress): Promise<Answered | { current: GatedRow; started: boolean }> {
  const { accepted, request, progress, parsed, name, ref, lines, sent } = press;
  if (progress.done.size === STEPS.length) return reply({ accepted, reason: "already-answered", request, text: `${name} was already answered${progress.option ? ` (${progress.option})` : ""}. Nothing was written.`, clearKeyboard: ref });
  const current = await deps.github.readRow(parsed);
  if (progress.done.size === 0 && !current.labels.includes(NEEDS_CHAIRMAN)) return reply({ accepted, reason: "no-longer-asking", request, text: stateText(name, current), clearKeyboard: ref });
  const { walk } = readWalk(latestBrief(current.comments)?.body ?? "");
  if (walk !== null) return walkPress(deps, { accepted, request, ref, name, lines, sent, walk, row: parsed, done: progress.done });
  return { current, started: progress.done.size > 0 };
}

async function pressAndCarry(deps: PressDeps, { accepted, isButton, started, progress, current, request, ref, name, parsed, lines, sent }: { accepted: Readonly<Record<string, any>>; isButton: boolean; started: boolean; progress: { done: Set<string>; option: string | null; }; current: GatedRow; request: string; ref: string; name: string; parsed: RowRef; lines: Record<string, any>[]; sent: Record<string, any>; }): Promise<Answered> {
  const press = isButton ? parseButtonData(accepted.data) : null;
  if (!started && press?.kind === "action" && SIDE_ACTIONS.has(press.name)) return sideAction(deps, { accepted, request, ref, name, lines, sent }, press.name);
  const option = started ? recordedOption(progress.option) : isButton ? optionFor(press, current.comments) : null;
  if (!started && isButton && option === null) return reply({ accepted, reason: "option-not-offered", request, text: `${name} does not offer that option any more. Nothing was written.` });
  const failed = await carryOut(deps, { row: parsed, request, ref, done: progress.done, option, text: isButton ? null : accepted.text });
  return failed === null
    ? reply({ accepted, reason: "answered", request, text: `Recorded on ${name}: ceo has it.`, clearKeyboard: ref })
    : reply({ accepted, reason: "write-failed", request, text: `Could not finish writing to ${name} (at ${failed}). Do it again to retry; nothing is written twice.` });
}

/**
 * The SENT line of message `ref`, when it is a request's.
 * @param lines the ledger's lines
 * @param ref the message's id
 */
function sentRequest(lines: Record<string, any>[], ref: string): Record<string, any> | null {
  return lines.find((line) => line.direction !== "in" && line.direction !== ANSWER_DIRECTION && line.status === STATUS.sent
    && line.providerMessageId === ref && typeof line.key === "string" && parseRequestKey(line.key) !== null) ?? null;
}

function progressOn(lines: Record<string, any>[], request: string, ref: string): { done: Set<string>; option: string | null; } {
  const mine = lines.filter((line) => line.direction === ANSWER_DIRECTION && line.request === request && line.messageRef === ref && STEPS.includes(line.step));
  return { done: new Set(mine.map((line) => line.step)), option: mine.find((line) => line.step === STEPS[0])?.option ?? null };
}

/**
 * The row as it is NOW: the answer to "what is asking" is read, never remembered.
 * @param name the row's name, `repo#number`
 * @param read the row as GitHub gives it now
 */
function stateText(name: string, read: RowFacts) {
  const labels = read.labels.length === 0 ? "no labels" : read.labels.join(", ");
  return `${name} is not asking you anything now (${read.state.toLowerCase()}; ${labels}). Nothing was written.`;
}

/**
 * The answer a press gets back: what it says, the request it is about, and the message whose keyboard is taken off, if any.
 * @param fields the press's `accepted` value, the reason, the request, the text, and `clearKeyboard`
 */
function reply(fields: ReplyFields): Answered {
  const { accepted, reason, request, text, clearKeyboard = null } = fields;
  return { action: "reply", reason, request, text, chatId: accepted.chatId, callbackQueryId: accepted.kind === "button" ? accepted.callbackQueryId : null, clearKeyboard };
}

/**
 * Does the steps `done` lacks, each recorded the moment it succeeds. A GitHub failure is recorded and returned, never thrown: the update
 * is already in the ledger (at-most-once), so the chairman is told and the next press resumes from the last recorded step.
 * Resolves to the step that failed, or null.
 * @param deps the presses' shared dependencies
 * @param writing the row, the request and its message, the steps done, and the option or the reply's text
 */
async function carryOut(deps: PressDeps, writing: Writing): Promise<string | null> {
  const { request, ref, done, option } = writing;
  const via = option ? "button" : "reply";
  const writes = writesOf(deps, writing);
  return writeSteps(deps.ledger, { request, ref, via, option, writes, steps: STEPS.filter((candidate) => !done.has(candidate)) });
}

function writesOf({ github, answerLabel, now }: PressDeps, writing: Writing) {
  const { row, ref, option, text } = writing;
  return {
    comment: () => github.comment(row, answerComment({ ref, at: new Date(now()).toISOString(), option, text })),
    "remove-label": () => github.removeLabel(row, NEEDS_CHAIRMAN),
    "set-answer": () => github.addLabel(row, answerLabel),
  };
}

async function writeSteps(ledger: AnswerLedger, { request, ref, via, option, steps, writes }: { request: string; ref: string; via: string; option: { id: string; label: string; } | null; steps: string[]; writes: ReturnType<typeof writesOf>; }): Promise<string | null> {
  for (const step of steps) {
    try {
      await writes[step as keyof typeof writes]();
    } catch (error) {
      ledger.append({ direction: ANSWER_DIRECTION, request, messageRef: ref, step: "failed", failedStep: step, via, error: describeError(error) });
      return step;
    }
    stepLine(ledger, { request, ref, step, via, option: option?.id ?? null });
  }
  return null;
}

function stepLine(ledger: AnswerLedger, { request, ref, step, via, option }: { request: string; ref: string; step: string; via: string; option: string | null; }) {
  ledger.append({ direction: ANSWER_DIRECTION, request, messageRef: ref, step, via, option });
}

/**
 * A press that leaves the request asking. `action` is one of SIDE_ACTIONS.
 * @param deps the presses' shared dependencies
 * @param press the press, its request and the row it names
 */
async function sideAction(deps: PressDeps, press: Press, action: string): Promise<Answered> {
  if (action === "later") return snooze(deps, press);
  if (action === "forme") return doItForMe(deps, press);
  return orderLiaison(deps, { ...press, step: action as "explain" | "stuck" });
}

/**
 * `forme`: one ledger line that `chairman:queue add` accepts as his OK for the message the press sat under; the row is untouched, because a press is a request and not an answer.
 * @param deps the presses' shared dependencies
 * @param press the press, its request and the row it names
 */
function doItForMe(deps: PressDeps, press: Press): Answered {
  const { ledger } = deps;
  const { accepted, request, ref, lines } = press;
  const again = lines.some((line) => line.direction === ANSWER_DIRECTION && line.step === FORME_STEP && line.messageRef === ref);
  if (again) return reply({ accepted, reason: "already-queued", request, text: FORME_ALREADY });
  ledger.append({ direction: ANSWER_DIRECTION, request, messageRef: ref, step: FORME_STEP, via: "button" });
  return reply({ accepted, reason: "queued-for-session", request, text: FORME_QUEUED });
}

/**
 * `later`: one ledger line, and the row is untouched.
 * @param deps the presses' shared dependencies
 * @param press the press, its request and the row it names
 */
function snooze(deps: PressDeps, press: Press): Answered {
  const { now, ledger } = deps;
  const { accepted, request, ref, name, lines } = press;
  const held = snoozedUntil(lines, request, now());
  if (held !== null) return reply({ accepted, reason: "already-snoozed", request, text: `Already snoozed until ${new Date(held).toISOString()}. ${name} still needs you.` });
  const until = new Date(now() + SNOOZE_MS).toISOString();
  ledger.append({ direction: ANSWER_DIRECTION, request, messageRef: ref, step: "snooze", via: "button", until });
  return reply({ accepted, reason: "snoozed", request, text: `Snoozed: no reminders about ${name} until ${until}. It still needs you.` });
}

/**
 * When `request`'s reminders are held back until, or null when they are not. A snooze ends when the request is ANSWERED or CLEARED after it: that
 * request is then a new ask, and 24 hours of silence earned by the old one must not swallow it. Epoch milliseconds.
 * @param lines the ledger's lines
 * @param request the request whose reminders are asked about
 * @param nowMs the time now, in epoch milliseconds
 */
export function snoozedUntil(lines: Record<string, any>[], request: string, nowMs: number): number | null {
  let until: number | null = null;
  for (const line of lines) {
    if (line.direction === ANSWER_DIRECTION && line.request === request) until = answerUntil(line, until);
    else if (line.key === request && line.kind === "cleared" && line.status === STATUS.sent) until = null;
  }
  return until !== null && until > nowMs ? until : null;
}

function answerUntil(line: Record<string, any>, until: number | null): number | null {
  if (line.step === "snooze") return Date.parse(line.until);
  if (line.step === STEPS[STEPS.length - 1]) return null;
  return until;
}

/**
 * The order to the liaison, recorded when it is queued and a failure recorded as one: a press that failed is retried by the next, and one that
 * succeeded is not repeated. A walk's step is `walkStep`: it is asked ONCE PER STEP, because a step that was not seen is sent again under a message of its own, and its order names the step.
 * @param deps the presses' shared dependencies
 * @param press the press, its request, and the step the order is about
 */
async function orderLiaison(deps: PressDeps, press: OrderPress): Promise<Answered> {
  const { orders, ledger } = deps;
  const { accepted, request, ref, name, lines, sent, step, walkStep } = press;
  if (askedBefore(lines, press)) return reply({ accepted, reason: "already-asked", request, text: `The liaison already has that for ${name}. Nothing was sent again.` });
  if (orders === undefined) return reply({ accepted, reason: "no-liaison", request, text: "I cannot reach the liaison from here. Nothing was sent." });
  const lead = orderLead(press);
  const result = await sendOrder(orders, { lead, sent, ref });
  if (!result.queued) return refusedOrder(ledger, press, result.say);
  ledger.append({ direction: ANSWER_DIRECTION, request, messageRef: ref, step, via: "button", handoff: result.handoff, taker: result.taker ?? RECIPIENT, ...(walkStep === undefined ? {} : { walkStep }) });
  if (result.told) return reply({ accepted, reason: "asked-fallback", request, text: result.told });
  return reply({ accepted, reason: "asked", request, text: step === "explain" ? `Asked the liaison for more on ${name}.` : `Told the liaison you are stuck at ${name}.` });
}

/**
 * Whether the order of this step was already recorded: for a walk's step, the step's own number, otherwise the message.
 * @param lines the ledger's lines
 * @param press the press, its request, the step and where it is
 */
function askedBefore(lines: Record<string, any>[], press: OrderPress): boolean {
  const { request, step, ref, walkStep } = press;
  return lines.some((line) => line.direction === ANSWER_DIRECTION && line.request === request && line.step === step
    && (walkStep === undefined ? line.messageRef === ref : line.walkStep === walkStep));
}

function orderLead({ step, name, walkStep, stepCount }: OrderPress): string {
  const where = walkStep === undefined ? name : `step ${walkStep} of ${stepCount} of ${name}`;
  return step === "explain" ? `the chairman asked for more on ${where}` : `the chairman is stuck at ${where}`;
}

/**
 * The failed order, recorded in the ledger, and the press told that nothing was sent.
 * @param ledger the ledger the presses write
 * @param press the press, its request and the step that failed
 * @param say the queue's words for the failure, kept in the ledger only
 */
function refusedOrder(ledger: AnswerLedger, press: OrderPress, say: string): Answered {
  const { accepted, request, ref, step } = press;
  ledger.append({ direction: ANSWER_DIRECTION, request, messageRef: ref, step: "failed", failedStep: step, via: "button", error: say });
  return reply({ accepted, reason: "order-refused", request, text: ORDER_LOST });
}

async function sendOrder(orders: Orders, { lead, sent, ref }: { lead: string; sent: Record<string, any>; ref: string; }): ReturnType<Orders["liaison"]> {
  try {
    return await orders.liaison({ text: `${lead}:\n\n${quoted(askOf(sent))}`, messageRef: ref });
  } catch (error) {
    return { queued: false, say: describeError(error), handoff: null };
  }
}

/**
 * A press on a request whose brief is a procedure. Done is the walk's; Stuck is the liaison's, once per step; Later and Explain more are as they are everywhere; anything else is not a button of a walk.
 * @param deps the presses' shared dependencies
 * @param press the press, its request, the row and the walk
 */
async function walkPress(deps: PressDeps, press: WalkPress): Promise<Answered> {
  const { accepted, request, ref, lines } = press;
  if (accepted.kind !== "button") return { action: "not-an-answer" };
  const button = parseButtonData(accepted.data);
  const { walks } = deps;
  if (walks === undefined) return reply({ accepted, reason: "no-walk", request, text: "I cannot read a step back from here, so I cannot walk you through this. Nothing was written." });
  const step = stepAt(lines, request, ref);
  if (button?.kind === "action" && button.name === "done") return walkDone(deps, walks, press);
  if (button?.kind === "action" && button.name === "stuck") return orderLiaison(deps, { ...press, step: "stuck", walkStep: step, stepCount: press.walk.steps.length });
  if (button?.kind === "action" && SIDE_ACTIONS.has(button.name)) return sideAction(deps, press, button.name);
  return reply({ accepted, reason: "not-a-step-button", request, text: `That is not one of the buttons of this walk-through. Nothing was written.` });
}

/**
 * The walk step a press is about: the step the message shows, else the walk's next one.
 * @param lines the ledger's lines
 * @param request the request the walk belongs to
 * @param ref the message the press sat under
 */
function stepAt(lines: Record<string, any>[], request: string, ref: string): number {
  const progress = walkProgress(lines, request);
  return stepOf(lines, request, ref) ?? progress.position;
}

/**
 * The walk's Done: the walk reads the step's `Verify:`, and the last verified step makes the three writes.
 * @param deps the presses' shared dependencies
 * @param walks the walk reader
 * @param press the press, its request, the row and the walk
 */
async function walkDone(deps: PressDeps, walks: Walks, press: WalkPress): Promise<Answered> {
  const { accepted, request, ref, walk, row, done } = press;
  const finish = () => carryOut(deps, { row, request, ref, done, option: { id: "done", label: ACTION_LABELS.done }, text: null });
  return walkReply(accepted, request, await walks.done({ request, ref, walk, finish }));
}

/**
 * What the walk said, with the keyboard it asks for and the hook that records its message.
 * @param accepted the value `createInbound` minted
 * @param request the request the walk belongs to
 * @param walked what the walk said
 */
function walkReply(accepted: Readonly<Record<string, any>>, request: string, walked: WalkReply): Answered {
  const { reason, text, buttons, recordSent, clearKeyboard = null } = walked;
  return { ...reply({ accepted, reason, request, text, clearKeyboard }), ...(buttons === undefined ? {} : { actions: buttonsOf(buttons) }), ...(recordSent === undefined ? {} : { recordSent }) };
}

/**
 * The option a press resolves the request with: an option the brief offers NOW, or `approve` / `done`, which are answers in their own words. Null for a press
 * that resolves nothing (data outside the vocabulary, or a word that is not an answer).
 * @param press the parsed button data
 * @param comments the row's comments
 */
function optionFor(press: ReturnType<typeof parseButtonData>, comments: { body: string; createdAt: string; authorAssociation?: string; }[]): { id: string; label: string; } | null {
  if (press === null) return null;
  if (press.kind === "option") return offeredOption(comments, press.id);
  return RESOLVING.has(press.name) ? { id: press.name, label: ACTION_LABELS[press.name] } : null;
}

/**
 * The option the brief offers NOW.
 * @param comments the row's comments
 * @param id the option's id
 */
function offeredOption(comments: { body: string; createdAt: string; authorAssociation?: string; }[], id: string): { id: string; label: string; } | null {
  const brief = latestBrief(comments);
  return brief === null ? null : parseChairmanOptions(brief.body).options.find((option) => option.id === id) ?? null;
}

/**
 * The option the started answer was made with; its comment is already written, so the label is not needed.
 * @param option the option id the first step recorded, or null
 */
function recordedOption(option: string | null): { id: string; label: string; } | null {
  return option === null ? null : { id: option, label: "" };
}
