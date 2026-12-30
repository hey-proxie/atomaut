import { readFileSync } from "node:fs";
import { dirname } from "node:path";

import { herdrRun, readAgents } from "../agents/herdr-agents.ts";
import type { SessionOption } from "../agents/herdr-agents.types.ts";
import { ORG_SESSION } from "../herdr-agents/org-session.ts";
import { attempt } from "../lib/attempt.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { thrownFields } from "../lib/thrown.ts";
import { recordDirectDelivery, recordOrder } from "../prompt-session/order-records.ts";
import { deepQueueRefusal, NOT_QUEUED_PREFIX, queueDepth, queueDepthNote } from "../prompt-session/queue-depth-refusals.ts";
import { attributed, resolveSender } from "../prompt-session/sender-identity.ts";
import { DECISION_FLAG, FYI_FLAG, NEEDS_DECISION_FLAG, parseStance, STANCE, stanceNote } from "../prompt-session/stance-declaration.ts";
import { deliveredText, PROMPT_REFUSED_PREFIX, promptWithContext, typePrompt } from "../prompt-session/terminal-prompt.ts";
import { repointedForReviewer } from "../reviewer/reviewer-gate-sync.ts";
import { homeSeatSession, SeatSessionRefusal } from "../seat/seat-session.ts";
import { CONTEXT_ACTION } from "../ticket-mode/seat-prompt/context-window.ts";
import { FYI_STALE_MS, handoffQueuePath, ledgerPathFrom, queueHandoff, readHandoffs } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { isLeadSeat } from "../ticket-mode/seat-prompt/handoff-queue/lead-seats.ts";
import { orderClockIn } from "../ticket-mode/seat-prompt/order-clock.ts";
import { allowanceRefusal, pausedNow, unavailableReason } from "../ticket-mode/seat-prompt/seat-allowance.ts";
import { promptable } from "../ticket-mode/seat-prompt/seat-delivery.ts";
import type { AllowanceRead, AppendOrderInput, CommandOrder, HoldFyiInput, LedgerAndClock, ParsedArguments, PromptOrder, QueuedWarningInput, QueueOrderInput, QueueRefusalInput, QueueWrite, RosterListing, TypingRefusalInput, UndeliverableInput, WriteQueuedInput } from "./prompt-session.types.ts";
export { DIRECT_RECORD_FILE, directRecordPath, failureLedgerPath, orderClass, orderKeys, recordDirectDelivery } from "../prompt-session/order-records.ts";
export { DEEP_QUEUE, deepQueueRefusal, NOT_QUEUED_PREFIX, queueDepth, queueDepthNote } from "../prompt-session/queue-depth-refusals.ts";
export { attributed, resolveSender, senderName } from "../prompt-session/sender-identity.ts";
export { DECISION_FLAG, FYI_FLAG, NEEDS_DECISION_FLAG, parseStance, STANCE, stanceNote } from "../prompt-session/stance-declaration.ts";
export type { Stance } from "../prompt-session/stance-declaration.types.ts";
export { clearThenPrompt, deliveredText, PROMPT_REFUSED_PREFIX, promptWithContext } from "../prompt-session/terminal-prompt.ts";
export { promptable } from "../ticket-mode/seat-prompt/seat-delivery.ts";

/**
 * `1` the order was NOT SENT -- nothing holds it and nothing will retry it; `2` it was not delivered now and
 * IS QUEUED, for the chat listener to deliver.
 *
 * ONLY A SEAT OF {@link LIVE_SEATS} IS QUEUED FOR, because the listener's drain is the one thing that delivers from the
 * queue. An order to any other seat that cannot take it now is refused with `1`, which is the only code that means
 * somebody has to send something again.
 */
export const EXIT = { OK: 0, REFUSED: 1, QUEUED: 2 };

/**
 * herdr, one call, as `prompt:session` runs it. Exported so `converse.ts` can hand `promptOrQueue` the same runner without spawning anything itself (the no-executor scan bounds that).
 * @param arguments_ the herdr command words, as `herdrRun` takes them
 */
export const defaultRun = (arguments_: string[]) => herdrRun(arguments_);

/**
 * The seats the chat listener serves: they take a chat message while working (HEY-69, {@link promptable}), since a message that waits for the turn to end is late, and
 * what is queued for one is delivered by the listener once the seat is free (`seat/seat-drain.ts`). No other seat has anything that delivers from the queue.
 */
export const LIVE_SEATS: readonly string[] = Object.freeze(["liaison"]);

/** What `prompt:session` tells its sender the window now is, per {@link CONTEXT_ACTION} (#3440): said of THIS delivery, never of the seat's kind. */
const CONTEXT_WORDS = Object.freeze({
  [CONTEXT_ACTION.KEPT]: "context kept (not cleared)",
  [CONTEXT_ACTION.COMPACTED]: "context compacted (not cleared; a summary of the window remains)",
  [CONTEXT_ACTION.CLEARED]: "on a cleared context",
});

/**
 * The `--ledger` flag names the directory of the handoff queue, which must be the one the chat listener delivers from. The text may come on stdin, because a shell argument holding backticks runs as command substitution.
 */
export function main() {
  refuseUnknownFlags(["--ledger", DECISION_FLAG, FYI_FLAG, NEEDS_DECISION_FLAG], {
    entry: new URL("prompt-session.ts", import.meta.url).href, command: "node packages/agent-org/src/sessions/prompt-session.ts" });
  const { stance, label, text } = commandOrder(process.argv.slice(2));
  const queue = handoffQueuePath(ledgerPathFrom(process.argv));
  const session = homeSeatSessionOrExit();
  const agents = readAgents({ run: defaultRun, session });
  const sender = resolveSender(defaultRun, process.env.HERDR_WORKSPACE_ID, session);
  process.exit(promptOrQueue({ run: defaultRun, label, text, agents, path: queue, stance, sender, session }));
}

const USAGE_MESSAGE = "usage: pnpm run prompt:session <label> \"<text>\"   (or text on stdin)\n";

/** @param arguments_ the command-line arguments after the program name */
function commandOrder(arguments_: string[]): CommandOrder {
  const parsed = parseStance(arguments_);
  if ("refusal" in parsed && parsed.refusal) refuseAndExit(parsed.refusal);
  const { stance, rest: operands } = parsed as ParsedArguments;
  const [label, ...rest] = operands;
  const text = rest.join(" ") || readFileSync(0, "utf8").trim();
  if (!label || !text) refuseAndExit(USAGE_MESSAGE);
  return { stance, label, text };
}

function refuseAndExit(message: string): never {
  process.stderr.write(message);
  return process.exit(EXIT.REFUSED);
}

/** {@link homeSeatSession}, or the command's refusal (nothing is typed into a session that is only guessed). */
function homeSeatSessionOrExit(): string {
  try {
    return homeSeatSession();
  } catch (error) {
    return exitRefusing(error);
  }
}

/**
 * Says a {@link SeatSessionRefusal} and ends the command with `EXIT.REFUSED`; anything else was not expected, and is thrown on.
 * @param error the thrown value
 */
function exitRefusing(error: unknown): never {
  if (!(error instanceof SeatSessionRefusal)) throw error;
  process.stderr.write(`${error.message}\n`);
  return process.exit(EXIT.REFUSED);
}

/**
 * {@link deliverOrQueue}, and the order's class in the failure ledger (#4452) once it has gone: every order that was queued or delivered, whoever sent it. A refused order
 * (`EXIT.REFUSED`) is recorded nowhere, as it is in no queue. `ledger` and `now` are for a test.
 * @param order the order to deliver, with its ledger and time when a test supplies them
 */
export function promptOrQueue(order: PromptOrder & LedgerAndClock): number {
  const { ledger = {}, now = Date.now(), ...delivery } = order;
  const code = deliverOrQueue(delivery);
  if (code !== EXIT.REFUSED) recordOrder(order.path, { label: order.label, text: order.text, sender: order.sender, now, io: ledger });
  return code;
}

/**
 * Delivers the order when its seat is between tasks. Otherwise queues it for a seat of {@link LIVE_SEATS}, and refuses it for any other. An FYI to a lead seat is held or refused before that check, because waking an idle lead seat is the cost an FYI declaration exists to refuse.
 * There is no depth gate on this path, because a seat between tasks takes the order now and joins no pile.
 * A reviewer's tree is re-pointed here, because the reviewer's sandbox cannot move its own tree, and only on this idle path: a reviewer mid-turn keeps its files.
 * A prompt refused after the seat was judged idle takes the same path as one to a busy seat, because the seat went to work in between; a refused clear does not, because the text already went and sending it again would deliver it twice.
 * @param order the order to deliver
 * @param order.run how herdr is called
 * @param order.label the seat the text goes to
 * @param order.text what is submitted to the seat
 * @param order.agents the roster read from herdr, or null when it could not be read
 * @param order.path the handoff queue's file
 * @param order.stance the sender's declaration: a decision, an FYI, or none
 * @param order.sender the session that asked, or null
 * @param order.sleep the clear's settle, passed on to the clear
 * @param order.checkout the seams {@link repointedForReviewer} takes
 * @param order.contextRoot the transcript root the compact check reads
 * @param order.clock the seat's last-order record and the time
 * @param order.live true to type the order into a working seat of {@link LIVE_SEATS}
 * @param order.session the herdr session the seat lives in
 * @param order.allowance why the seat is out of usage allowance, or null
 * @returns the exit code
 */
function deliverOrQueue({ run, label, text, agents, path, stance, sender, sleep, checkout, contextRoot, clock = orderClockIn(`${dirname(path)}/last-order`), live = false, session = ORG_SESSION,
  allowance = allowanceRead(run, dirname(path), { session }) }: PromptOrder): number {
  const leadFyi = (stance === STANCE.FYI || stance === STANCE.UNDECLARED) && isLeadSeat(label);
  if (leadFyi) return holdFyi({ label, text, agents, path, stance, sender });
  const typedLive = live && isTakingChatWhileBusy(label, agents);
  const why = typingRefusal({ label, agents, typedLive, allowance });
  if (why) return queueOrLose({ label, text, why, agents, path, stance, sender });
  if (typedLive) return promptLive({ run, label, text, agents, path, stance, sender, clock, session });
  return promptDirect({ run, label, text, agents, path, stance, sender, sleep, checkout, contextRoot, clock, session });
}

function promptDirect({ run, label, text, agents, path, stance, sender, sleep, checkout, contextRoot, clock, session }: PromptOrder): number {
  const { prompt } = repointedForReviewer({ session: label, prompt: text }, checkout);
  const { action, report } = promptWithContext(run, { label, text: prompt }, { ...(sender !== null && { sender }), sleep, contextRoot, clock, session });
  if (report?.startsWith(PROMPT_REFUSED_PREFIX)) return queueOrLose({ label, text, why: report, agents, path, stance, sender });
  recordDirectDelivery(path, { label, text, sender, cleared: action === CONTEXT_ACTION.CLEARED && !report, decision: stance === STANCE.DECISION });
  if (report) return reportRefusedClear(report);
  process.stdout.write(`PROMPTED ${label}, ${(CONTEXT_WORDS as Record<string, string>)[action]}\n`);
  return EXIT.OK;
}

function reportRefusedClear(report: string): number {
  process.stderr.write(`${report}\n`);
  return EXIT.REFUSED;
}

/**
 * Why the order to `label` is not to be typed now, or `null`: the seat may not be prompted ({@link promptable} on `agents`, which a `typedLive` order to a
 * working live seat passes), or it is out of usage allowance. `allowance` is asked only of an order that would be typed, so a seat that may not be prompted
 * is queued without the herdr and transcript read (HEY-79).
 */
function typingRefusal({ label, agents, typedLive, allowance }: TypingRefusalInput): string | null {
  return (typedLive ? null : promptable(label, agents)) ?? allowance(label);
}

/**
 * The production allowance read: the account's pause as recorded in `stateDirectory`, which the tick owns and writes, else the seat's own word, asked through
 * `run`, in herdr's `session` (`org` by default). Nothing is read until a seat is asked about.
 */
export function allowanceRead(run: PromptOrder["run"], stateDirectory: string, { session }: SessionOption = {}): AllowanceRead {
  return (label) => allowanceRefusal(pausedNow(Date.now(), { dir: stateDirectory }), (seat) => unavailableReason(seat, { run, session }))(label);
}

/** Whether `label` is a seat of {@link LIVE_SEATS} that `agents` reports working: a `blocked` or `unknown` one is refused and queued as any seat is. */
const isTakingChatWhileBusy = (label: string, agents: PromptOrder["agents"]): boolean =>
  LIVE_SEATS.includes(label) && agents?.find((agent) => agent.label === label)?.status === "working";

/**
 * Type the `order` into a working seat: one `agent prompt`, and never a `/clear` or `/compact`, which would wipe the work the message is about.
 * A prompt herdr refuses (the seat went `blocked` in between) is queued with its reason.
 */
function promptLive(order: PromptOrder): number {
  const { run, label, text, agents, path, stance, sender, clock, session = ORG_SESSION } = order;
  const refusal = typePrompt({ run, session, label }, () => `${deliveredText({ label, text, sender }, { followUp: true })}${overtakenNote(label, path)}`);
  if (refusal !== null) return queueOrLose({ label, text, why: refusal, agents, path, stance, sender });
  clock?.recordOrder(label);
  recordDirectDelivery(path, { label, text, sender, cleared: false, decision: stance === STANCE.DECISION, live: true });
  process.stdout.write(`PROMPTED ${label} live, mid-turn\n`);
  return EXIT.OK;
}

/**
 * What a live order adds when orders queued before it are still to reach `label`: it overtakes them, and the seat must not take them for newer. An FYI
 * asks nothing and is not counted; a queue at `path` that cannot be read adds nothing.
 */
function overtakenNote(label: string, path: string): string {
  const read = attempt(() => readHandoffs(path).filter((entry) => entry.session === label && !entry.fyi).length);
  if (!read.ok || read.value === 0) return "";
  return `\n\n(${read.value} order(s) queued for you before this one have not reached you yet. They arrive later, and are older than this.)`;
}

/**
 * AN ORDER THAT CANNOT BE TYPED NOW: queued for a seat something delivers to, and refused for any other. Returns the exit code, and reports on stderr either way.
 *
 * ONLY A SEAT OF {@link LIVE_SEATS} HAS A QUEUE, because the chat listener's drain is all that delivers from it. For any other seat a queue entry would wait for ever
 * while its author was told it is held, so the order is refused and the author, who is still at the terminal, sends it again ({@link undeliverable}).
 *
 * WHAT IT DOES NOT DO IS RETRY: a standing seat is CLEARED first and a retry that wins the race wipes the work it
 * interrupted (a per-row instance is not cleared, #2483, so for one the retry is only a second copy).
 *
 * A LIVE SEAT'S QUEUE CAN REFUSE AN ORDER TOO (#2167). The name is checked first, because a typo is an author error whatever the seat
 * is; whether anything delivers to the seat second; and {@link deepQueueRefusal} last, because a report joining a stalled inbox is not a message at all.
 *
 * THE ORDER IS WRITTEN WITH ITS DECLARATION (#2222): `stance` says whether the sender declared it a
 * decision, an FYI, or nothing, and the queue entry records the first as `decision: true`. The author is
 * told what was recorded ({@link stanceNote}), including when it was the default.
 *
 * THE ENTRY CARRIES ITS SENDER (#2344): the asker is known only at this call, so the queued `prompt` is
 * {@link attributed} text and the later delivery names who asked. `sender` is `null` when unknown.
 *
 * @param order the order to queue
 * @param order.label the seat the order is for
 * @param order.text the order's text
 * @param order.why why the order is not typed now
 * @param order.agents the roster read from herdr, or null when it could not be read
 * @param order.path the handoff queue's file
 * @param order.stance the sender's declaration, undeclared by default
 * @param order.sender the session that asked, or null
 * @returns the exit code
 */
export function queueOrLose({ label, text, why, agents, path, stance = STANCE.UNDECLARED, sender }: QueueOrderInput): number {
  const queued = appendOrder({ label, text, why, agents, path, stance, sender });
  if ("code" in queued) return queued.code;
  process.stderr.write(queuedWarning({ id: queued.entry.id, label, why }));
  process.stderr.write(stanceNote(stance));
  process.stderr.write(queueDepthNote(label, path));
  return EXIT.QUEUED;
}

function queuedWarning({ id, label, why }: QueuedWarningInput): string {
  return `NOT PROMPTED NOW: ${why}.\n`
    + `QUEUED ${id} -- the chat listener tries "${label}" again every minute, and delivers it once that session is between tasks. DO NOT RETRY: a retry that lands the instant it goes idle is a second `
    + "copy, and for a standing seat whose previous order was NOT recent, which is cleared first, it also wipes whatever it was "
    + "working on (a per-row instance -- a spawned `worker-<n>`, a `reviewer-<n>` -- is never cleared, and a seat whose previous order "
    + "was under 30 minutes ago is kept or compacted, not cleared).\n";
}

/**
 * THE SHARED HALF OF QUEUEING: refuse a name the org does not know, a seat nothing delivers to and a pile that is too deep, then write the entry. Returns the entry, or the exit code
 * of a refusal that has already been printed -- so the two callers differ only in what they SAY about a queued order.
 * The depth is refused before the write, because a refusal after it would leave the order on the queue it was refused for joining.
 *
 * @param order `fyi` marks an entry {@link holdFyi} wrote, for the delivery to hold
 * @param order.label the string
 * @param order.text the string
 * @param order.why the string
 * @param order.agents the list of object with `label`, `status` or literal
 * @param order.path the string
 * @param order.stance the Stance
 * @param order.sender the string or literal
 * @param order.fyi `fyi` marks an entry {@link holdFyi} wrote, for the delivery to hold
 */
function appendOrder({ label, text, why, agents, path, stance, sender, fyi = false }: AppendOrderInput): QueueWrite {
  const isDecision = stance === STANCE.DECISION;
  const refusal = queueRefusalOf({ label, text, why, agents, path, decision: isDecision, fyi });
  if (refusal !== null) {
    process.stderr.write(refusal);
    return { code: EXIT.REFUSED };
  }
  return writeQueued({ label, text, why, path, sender, decision: isDecision, fyi });
}

function queueRefusalOf({ label, text, why, agents, path, decision, fyi }: QueueRefusalInput): string | null {
  if (!queueable(label, agents)) return `${NOT_QUEUED_PREFIX}${why}. Nothing will retry this -- a name the org `
      + "does not know is an author error, not a busy session. Fix the name and run it again.\n";
  if (!LIVE_SEATS.includes(label)) return undeliverable({ label, text, why, fyi });
  return deepQueueRefusal(queueDepth(label, path).mine, { label, text, decision });
}

/**
 * The refusal of an order to a seat nothing delivers a queued order to, with the order's text, which may have come on stdin and exist nowhere else.
 * @param order the refused order
 * @param order.label the seat the order is for
 * @param order.text the order's text
 * @param order.why why it is not typed now
 * @param order.fyi whether it was to be held for the seat's next order: such an order is not typed into an idle seat either, so sending it again unchanged would not help
 */
function undeliverable({ label, text, why, fyi }: UndeliverableInput): string {
  const remedy = fyi
    ? `Nothing on this host would hand it over later. Write it on the row, or send it again with ${DECISION_FLAG} if it needs an answer.`
    : `Nothing on this host would deliver it later: run it again when "${label}" is between tasks.`;
  return `${NOT_QUEUED_PREFIX}${why}. THIS ORDER WAS NOT SENT. ${remedy}\nYOUR ORDER, UNCHANGED:\n${text}\n`;
}

function writeQueued({ label, text, why, path, sender, decision, fyi }: WriteQueuedInput): QueueWrite {
  try {
    return { entry: queueHandoff(path, { session: label, prompt: attributed(text, sender), decision, fyi }) };
  } catch (error) {
    process.stderr.write(`NOT PROMPTED, AND NOT QUEUED: ${why}; and the queue at ${path} could not be `
      + `written (${String(thrownFields(error).message ?? error).split("\n", 1)[0].slice(0, 120)}). `
      + "THIS ORDER IS LOST -- nothing else holds a copy. Send it again.\n");
    return { code: EXIT.REFUSED };
  }
}

/**
 * CAN A LATER ATTEMPT OUTLAST THIS REFUSAL, or is it one only the author can fix?
 *
 * THE WHOLE VALUE OF THE QUEUE IS THAT IT DELIVERS WITHOUT ANYONE WATCHING, which is exactly why a
 * misaddressed order must never reach it: `"reviewr"` is not a session that will be free later, it is a
 * typo, and queueing it would hold an order nobody is waiting for until `HANDOFF_STALE_MS` names it two
 * hours from now. An author who is still at the terminal can fix that in one second.
 *
 * Everything else may queue, INCLUDING a failed roster read. `agents === null` is "could not ask herdr",
 * not "no such session" -- the target may be perfectly fine and the next attempt can ask again, so the
 * order survives. Queueing on a refusal we could not classify errs toward the order existing somewhere,
 * which is this file's whole subject.
 *
 * @param label the seat the order is for
 * @param agents the roster read from herdr, or null when it could not be read
 */
export function queueable(label: string, agents: RosterListing): boolean {
  if (agents === null) return true;
  return agents.some((a) => a.label === label);
}

/**
 * AN FYI TO A LEAD SEAT NEVER WAKES OR CLEARS IT, idle or not (chairman, 2026-10-04, #3562). For a seat of {@link LIVE_SEATS} it is queued: it waits for the seat's
 * next queued order, rides in it, and is dropped if it is still waiting after {@link FYI_STALE_MS}. For any other seat it is refused, since no order is delivered from the queue for it to ride in.
 * The sender is told exactly that, because "QUEUED" alone is the line an author reads as "it will be delivered soon" and then asks again.
 *
 * @param order the FYI being held
 * @param order.label the seat it is for
 * @param order.text the order's text
 * @param order.agents the roster read from herdr, or null when it could not be read
 * @param order.path the handoff queue's file
 * @param order.stance the sender's declaration
 * @param order.sender the session that asked, or null
 */
export function holdFyi({ label, text, agents, path, stance, sender }: HoldFyiInput): number {
  const why = `an order that declares no decision never wakes or clears "${label}"`;
  const queued = appendOrder({ label, text, why, agents, path, stance, sender, fyi: true });
  if ("code" in queued) return queued.code;
  process.stderr.write(`HELD ${queued.entry.id} -- ${why}. It rides in the next real order queued for "${label}" and `
    + `is DROPPED if none comes within ${Math.round(FYI_STALE_MS / 3_600_000)}h. If this needs an answer, send it again with ${DECISION_FLAG} -- the same words are the same order, `
    + "so it is not queued twice; if it can go on a row, write it there.\n");
  process.stderr.write(stanceNote(stance));
  process.stderr.write(queueDepthNote(label, path));
  return EXIT.QUEUED;
}
