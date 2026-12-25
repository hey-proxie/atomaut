import type { Readers } from "../placeholders.types.ts";
import { prepareReply } from "../replies/reply.ts";
import type { Prepared } from "../replies/reply.ts";
import { stepLine } from "../sources/requests.ts";
import type { Step, Verify, Walk } from "../sources/requests.types.ts";

/**
 * A step advances only when a fresh read of its `Verify:` placeholder shows what the brief expected, never on an echo of Done; a step with no `Verify:` is confirmed on Done alone, and the chairman is told so.
 * Walk lines carry no `key`, because the fold in `ledger.ts` would take a keyed line for a notification.
 * The last step's `confirmed` line is written after the row is answered, so a failed label write leaves the walk on that step and the next Done finishes it.
 * Stuck, Explain more and Later are not here: the liaison orders and the snooze in `answers.ts` already handle them.
 */
export const WALK_DIRECTION = "walk";
const CANNOT_CHECK = "Thanks. I can't check that one from here, so I'm taking your word for it.";
const SEEN = "That shows, thanks.";
const NOT_SEEN = "I can't see it yet.";
const NOT_READ = "I can't see it: I couldn't read it just now.";

/** The buttons a step message carries, by word (`answers.ts` draws them): the first time, and after a read that did not show it. */
export const STEP_BUTTONS = Object.freeze(["done", "stuck", "explain"]);
export const RETRY_BUTTONS = Object.freeze(["done", "stuck", "later"]);

/** `position` is the step awaiting Done (1-based; one past the last once every step is confirmed). `shown` is by message ref. */
export type Progress = { position: number; shown: Map<string, { step: number; text: string; request: string }>; shownSteps: Set<number> };

/**
 * The step the walk is on, for the watcher's first message and its reminders.
 * @param lines the ledger's lines
 * @param request the request key the walk belongs to
 */
export function walkPosition(lines: Record<string, any>[], request: string): number {
  return walkProgress(lines, request).position;
}

/**
 * Where one request's walk is, read from the ledger and nowhere else.
 * @param lines the ledger's lines
 * @param request the request key the walk belongs to
 */
export function walkProgress(lines: Record<string, any>[], request: string): Progress {
  const mine = lines.filter((line) => line.direction === WALK_DIRECTION && line.walk === walkKey(request));
  const confirmed = mine.filter((line) => line.event === "confirmed").map((line) => Number(line.step));
  const shownLines = mine.filter((line) => line.event === "shown");
  return {
    position: Math.max(0, ...confirmed) + 1,
    shown: new Map(shownLines.map((line) => [String(line.messageRef), { step: Number(line.step), text: String(line.text ?? ""), request }])),
    shownSteps: new Set(shownLines.map((line) => Number(line.step))),
  };
}

/**
 * The key every line of one request's walk carries, from `request:<repo>#<n>`.
 * @param request the request key, `request:<repo>#<n>`
 */
export function walkKey(request: string): string {
  return `walk:${request}`;
}

/**
 * The request a step message belongs to, for a message the core did not send: the walk's later steps are sent by the listener, so `answers.ts` finds them here.
 * The result is shaped like the core's sent line, as far as a press needs it.
 * @param lines the ledger's lines
 * @param ref the message reference of the step message
 */
export function stepMessageOf(lines: Record<string, any>[], ref: string): { key: string; text: string; } | null {
  const shown = lines.find((line) => line.direction === WALK_DIRECTION && line.event === "shown" && String(line.messageRef) === ref);
  return shown === undefined ? null : { key: String(shown.request), text: String(shown.text ?? "") };
}

/** `verified` is whether a read decided it (false for a step with no `Verify:`); `checked` is what the read said. */
export type Verdict = { advance: boolean; words: string; checked: string | null; verified: boolean };

/** What the listener sends. `recordSent` is called with the sent message's ref, and writes the `shown` line that makes a press under it known. */
export type WalkReply = { reason: string; text: string; buttons?: readonly string[]; recordSent?: (messageRef: string) => void; clearKeyboard?: string | null };

/**
 * The walk's `done` handles a Done press on a step message. Its `finish` answers the request on its row and resolves to the step that failed, or null.
 * @param options the ledger, the readers and the clock the walk uses
 * @param options.ledger the ledger the walk reads and appends its lines to
 * @param options.ledger.append adds a line to the ledger
 * @param options.ledger.read returns every line of the ledger
 * @param options.readers the readers that resolve a step's placeholder
 * @param options.now the clock, in epoch milliseconds
 */
export function createWalk({ ledger, readers, now }: {
        ledger: { append: (entry: Record<string, unknown>) => Record<string, any>; read: () => Record<string, any>[]; };
        readers: Readers; now: () => number;
    }) {
  return {
    done: (press: Press): Promise<WalkReply> => handleDone({ ledger, readers, now }, press),
  };
}

type Ledger = Parameters<typeof createWalk>[0]["ledger"];
type Press = { request: string; ref: string; walk: Walk; finish: () => Promise<string | null>; };
type StepFields = { step: number; messageRef: string; checked: string | null; verified: boolean; };

async function handleDone({ ledger, readers, now }: Parameters<typeof createWalk>[0], press: Press): Promise<WalkReply> {
  const { request, ref, walk } = press;
  const progress = walkProgress(ledger.read(), request);
  const step = stepOf(ledger.read(), request, ref) ?? progress.position;
  const total = walk.steps.length;
  if (step < progress.position) return staleStep({ request, ref, walk, progress, total, shownWhenSent: (shown) => shownWhenSent(ledger, shown) });
  const verdict = await judge(walk.steps[step - 1], { readers, now });
  return actOnVerdict(ledger, press, { step, verdict });
}

function actOnVerdict(ledger: Ledger, { request, ref, walk, finish }: Press, { step, verdict }: { step: number; verdict: Verdict; }): WalkReply | Promise<WalkReply> {
  const fields = { step, messageRef: ref, checked: verdict.checked, verified: verdict.verified };
  if (!verdict.advance) return notSeen(ledger, { request, walk, verdict, fields });
  const confirm = () => recordLine(ledger, request, { event: "confirmed", ...fields });
  const total = walk.steps.length;
  if (step === total) return finishWalk({ request, ref, walk, verdict, finish, confirm });
  confirm();
  return { ...advanced({ ledger, request, total, step: step + 1, text: walk.steps[step].text, words: verdict.words }), clearKeyboard: ref };
}

function notSeen(ledger: Ledger, { request, walk, verdict, fields }: { request: string; walk: Walk; verdict: Verdict; fields: StepFields; }): WalkReply {
  const { step, messageRef } = fields;
  recordLine(ledger, request, { event: "unseen", ...fields });
  return { reason: "not-seen", text: verdict.words, buttons: RETRY_BUTTONS, recordSent: shownWhenSent(ledger, { request, step, text: walk.steps[step - 1].text }), clearKeyboard: messageRef };
}

function advanced({ ledger, request, total, step, text, words }: { ledger: Ledger; request: string; total: number; step: number; text: string; words: string; }): WalkReply {
  return {
    reason: "advanced", text: `${words}\n\n${stepLine({ position: step, total, text })}`, buttons: STEP_BUTTONS, recordSent: shownWhenSent(ledger, { request, step, text }),
  };
}

function shownWhenSent(ledger: Ledger, { request, step, text }: { request: string; step: number; text: string; }): (messageRef: string) => void {
  return (messageRef) => recordLine(ledger, request, { event: "shown", step, messageRef, text });
}

function recordLine(ledger: Ledger, request: string, fields: { event: string; } & Record<string, unknown>) {
  ledger.append({ direction: WALK_DIRECTION, walk: walkKey(request), request, ...fields });
}

/**
 * One read is made and the words are built from it, so the value compared is the value shown. The text around the placeholder holds no claim for the checker to refuse.
 * @param step the step being judged
 * @param step.verify the read and the value it should show, or null when the step has no `Verify:`
 * @param deps the readers and the clock used to read the placeholder
 * @param deps.readers the readers that resolve placeholders
 * @param deps.now the clock, in epoch milliseconds
 */
async function judge({ verify }: Step, { readers, now }: { readers: Readers; now: () => number; }): Promise<Verdict> {
  if (verify === null) return { advance: true, words: CANNOT_CHECK, checked: null, verified: false };
  const prepared = await prepareReply(`I read: ${verify.read}`, { readers, now });
  if (prepared.outcome !== "checked") return { advance: false, words: `${NOT_READ}\n${await unreadable(prepared, { readers, now })}`, checked: null, verified: true };
  const value = prepared.values[verify.read];
  const shows = matches(verify, value);
  return { advance: shows, words: `${shows ? SEEN : NOT_SEEN}\n${prepared.text}`, checked: value, verified: true };
}

/**
 * Whether what was read is what the brief said it should be (case is not a difference).
 * @param verify the check the brief asked for
 * @param verify.compare `is` for an exact match, otherwise the value must contain the expected one
 * @param verify.expected the value the brief said the read should show
 * @param value what the read showed
 */
function matches({ compare, expected }: Verify, value: string): boolean {
  const [read, wanted] = [value.trim().toLowerCase(), expected.toLowerCase()];
  return compare === "is" ? read === wanted : read.includes(wanted);
}

/**
 * Why a read could not be made, as the chairman may be told it: the "could not check" form is passed through the checker that refused, as it was written to be, and states nothing.
 * @param prepared the reply check that did not come back checked
 * @param deps the readers and the clock
 * @param deps.readers the readers that resolve placeholders
 * @param deps.now the clock, in epoch milliseconds
 */
async function unreadable(prepared: Prepared, deps: { readers: Readers; now: () => number; }): Promise<string> {
  if (prepared.outcome === "checked") return "";
  if (prepared.sendable === undefined) return prepared.problems.map((problem) => problem.reason).join("; ");
  const told = await prepareReply(prepared.sendable, deps);
  return told.outcome === "checked" ? told.text : prepared.sendable;
}

/**
 * The step a message shows. A step message the listener sent says so itself (`shown`); a message the CORE sent (the ask, an update, a reminder) showed the step the walk was on WHEN IT WENT, which the
 * ledger's order answers: one past the highest step confirmed before its line. Null for a message that is neither, which the caller takes to be the step the walk is on now.
 * @param lines the ledger's lines
 * @param request the request key the walk belongs to
 * @param ref the message reference of the message pressed
 */
export function stepOf(lines: Record<string, any>[], request: string, ref: string): number | null {
  const shown = lines.find((line) => line.direction === WALK_DIRECTION && line.event === "shown" && String(line.messageRef) === ref);
  if (shown !== undefined) return Number(shown.step);
  const at = lines.findIndex((line) => line.key === request && line.status === "sent" && String(line.providerMessageId) === ref);
  return at === -1 ? null : walkProgress(lines.slice(0, at), request).position;
}

/**
 * A Done on a message whose step is already confirmed: nothing is written, and the chairman is told where the walk is. When the step the walk is on never reached him (its send failed, or the
 * process stopped between the line and the message), it is sent again, which is how a walk resumes from the ledger without a second Done.
 * Step 1 is the request's own message, which the core sent, and a position past the last has no step left to send.
 * @param options the request, the message, the walk and its progress
 * @param options.request the request key the walk belongs to
 * @param options.ref the message reference of the Done press
 * @param options.walk the walk the step belongs to
 * @param options.progress where the walk is
 * @param options.total how many steps the walk has
 * @param options.shownWhenSent the function that records a step message once it has a ref
 */
function staleStep({ request, ref, walk, progress, total, shownWhenSent }: {
        request: string; ref: string; walk: Walk; progress: Progress; total: number;
        shownWhenSent: (shown: { request: string; step: number; text: string; }) => (messageRef: string) => void;
    }): WalkReply {
  const { position } = progress;
  const told = "That step was already confirmed. Nothing was written again.";
  if (position > total || position === 1 || progress.shownSteps.has(position)) return { reason: "already-confirmed", text: told, clearKeyboard: ref };
  const text = walk.steps[position - 1].text;
  return {
    reason: "resent", text: `${told}\n\n${stepLine({ position, total, text })}`, buttons: STEP_BUTTONS, recordSent: shownWhenSent({ request, step: position, text }), clearKeyboard: ref,
  };
}

async function finishWalk({ request, ref, walk, verdict, finish, confirm }: { request: string; ref: string; walk: Walk; verdict: Verdict; finish: () => Promise<string | null>; confirm: () => void; }): Promise<WalkReply> {
  const failed = await finish();
  if (failed !== null) return { reason: "write-failed", text: `${verdict.words}\n\nCould not finish writing to ${request.slice("request:".length)} (at ${failed}). Press Done again to retry; nothing is written twice.` };
  confirm();
  const unblocks = walk.unblocks === "" ? "" : ` This unblocks: ${walk.unblocks}`;
  return { reason: "answered", text: `${verdict.words}\n\nThat was the last step.${unblocks}\nRecorded on the row: ceo has it.`, clearKeyboard: ref };
}
