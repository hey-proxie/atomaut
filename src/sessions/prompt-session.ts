// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: pnpm run prompt:session <label> "<text>"   (text may also come on stdin)
import { pathToFileURL } from "node:url";
import { realpathSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { herdrRun, ORG_SESSION, readAgents } from "../agents/herdr-agents.ts";
import type { SessionOption } from "../agents/herdr-agents.types.ts";
import { orderClockIn } from "../ticket-mode/seat-prompt/order-clock.ts";
import { CONTEXT_ACTION } from "../ticket-mode/seat-prompt/context-window.ts";
import { homeSeatSession, SeatSessionRefusal } from "../seat/seat-session.ts";
import { allowanceRefusal, pausedNow, unavailableReason } from "../ticket-mode/seat-prompt/seat-allowance.ts";
import { promptable } from "../ticket-mode/seat-prompt/seat-delivery.ts";
import { attempt } from "../lib/attempt.ts";
import { queueHandoff, handoffQueuePath, ledgerPathFrom, readHandoffs, isLeadSeat, FYI_STALE_MS } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { repointedForReviewer } from "../reviewer/reviewer-gate-sync.ts";
import { recordDirectDelivery, recordOrder } from "../prompt-session/order-records.ts";
import type { LedgerIo } from "../prompt-session/order-records.types.ts";
import { NOT_QUEUED_PREFIX, queueDepthNote, queueDepth, deepQueueRefusal } from "../prompt-session/queue-depth-refusals.ts";
import { attributed, resolveSender } from "../prompt-session/sender-identity.ts";
import { PROMPT_REFUSED_PREFIX, promptWithContext, typePrompt, deliveredText } from "../prompt-session/terminal-prompt.ts";
import { DECISION_FLAG, FYI_FLAG, NEEDS_DECISION_FLAG, STANCE, stanceNote, parseStance } from "../prompt-session/stance-declaration.ts";
import type { Stance } from "../prompt-session/stance-declaration.types.ts";
export { promptable } from "../ticket-mode/seat-prompt/seat-delivery.ts";
export { DECISION_FLAG, FYI_FLAG, NEEDS_DECISION_FLAG, STANCE, parseStance, stanceNote } from "../prompt-session/stance-declaration.ts";
export type { Stance } from "../prompt-session/stance-declaration.types.ts";
export { DEEP_QUEUE, NOT_QUEUED_PREFIX, deepQueueRefusal, queueDepth, queueDepthNote } from "../prompt-session/queue-depth-refusals.ts";
export { DIRECT_RECORD_FILE, directRecordPath, failureLedgerPath, orderClass, orderKeys, recordDirectDelivery } from "../prompt-session/order-records.ts";
export { PROMPT_REFUSED_PREFIX, clearThenPrompt, deliveredText, promptWithContext } from "../prompt-session/terminal-prompt.ts";
export { attributed, resolveSender, senderName } from "../prompt-session/sender-identity.ts";

/**
 * `1` the order is LOST -- nothing holds it and nothing will retry it; `2` it was not delivered now and
 * IS QUEUED for the next tick.
 *
 * `2` WAS `NOT_WAKEABLE` AND THE RENAME IS THE CHANGE (#1966). The number is the same because the shell
 * contract is; what it means is not. It used to say "this session may not receive a prompt", full stop,
 * and the order ended there -- the author was the only thing in the world that knew an order existed. It
 * now says the order is on the queue `wake.ts` delivers from, so `2` is a DEFERRAL rather than a
 * failure, and `1` is the only code that means somebody has to send something again.
 */
export const EXIT = { OK: 0, REFUSED: 1, QUEUED: 2 };

/**
 * herdr, one call, as `prompt:session` runs it. Exported so `converse.ts` can hand `promptOrQueue` the same runner without spawning anything itself (the no-executor scan bounds that).
 * @param args the herdr command words, as `herdrRun` takes them
 */
export const defaultRun = (args: string[]) => herdrRun(args);

/** The seats that take a chat message while working (HEY-69, {@link promptable}). Its whole job is the chat, so a message that waits for its turn to end is late. */
export const LIVE_SEATS: readonly string[] = Object.freeze(["liaison"]);

/** What `prompt:session` tells its sender the window now is, per {@link CONTEXT_ACTION} (#3440): said of THIS delivery, never of the seat's kind. */
const CONTEXT_WORDS = Object.freeze({
  [CONTEXT_ACTION.KEPT]: "context kept (not cleared)",
  [CONTEXT_ACTION.COMPACTED]: "context compacted (not cleared; a summary of the window remains)",
  [CONTEXT_ACTION.CLEARED]: "on a cleared context",
});

/**
 * Deliver the order if the session is between tasks, queue it if not. Returns the exit code.
 *
 * AN ORDER IS TYPED ONLY INTO A SEAT WITH USAGE ALLOWANCE (HEY-79): one typed during a limit is answered with the limit message and offered to nobody
 * again, so it is queued, for the tick to deliver once the allowance is back. A seat that may not be prompted is queued without asking.
 *
 * ONE ORDER, ONE RECORD: an order leaves a queue entry ({@link queueOrLose}) or a direct line
 * ({@link recordDirectDelivery}), never both, and the direct line is written only once the prompt landed.
 *
 * @param {{run: (args: string[]) => string, label: string, text: string, agents: {label: string, status: string}[] | null,
 *          path: string, stance: Stance, sender: string | null, sleep?: (ms: number) => void,
 *          checkout?: import("../wake.ts").CheckoutDeps, contextRoot?: string, clock?: import("../wake.ts").OrderClock}} order
 *   `live` types it into a working seat of {@link LIVE_SEATS} (HEY-69), `clock` is the seat's last-order record, beside the queue by default (#3440), and `contextRoot` the transcript root it is read against; `sleep` is the clear's settle, passed to {@link clearThenPrompt} (#2546); `checkout` is {@link repointedForReviewer}'s seams
 * @returns {number}
 */
type PromptOrder = {
        run: (args: string[]) => string; label: string; text: string; agents: { label: string; status: string; }[] | null;
        path: string; stance: Stance; sender: string | null; sleep?: (ms: number) => void;
        checkout?: import("../ticket-mode/reviewer-gate/review-checkout.ts").CheckoutDeps; contextRoot?: string; clock?: import("../ticket-mode/seat-prompt/order-clock.ts").OrderClock;
        /** Type the order into a working seat of {@link LIVE_SEATS}. No command-line flag sets it. */
        live?: boolean;
        /** The herdr session the seat lives in, `org` unless a caller that means this host's seats passes {@link homeSeatSession} (HEY-103): the tick's callers read an `org` roster. */
        session?: string;
        /** Why a seat is out of usage allowance, or `null`; {@link allowanceRead} by default. */
        allowance?: (label: string) => string | null;
    };

/**
 * The `--ledger` flag must mean here what it means to `wake.ts`, because both halves of the handoff queue must read the same directory. The text may come on stdin, because a shell argument holding backticks runs as command substitution.
 */
function main() {
  refuseUnknownFlags(["--ledger", DECISION_FLAG, FYI_FLAG, NEEDS_DECISION_FLAG], {
    entry: import.meta.url, command: "node packages/agent-org/src/sessions/prompt-session.ts" });
  const { stance, label, text } = commandOrder(process.argv.slice(2));
  const queue = handoffQueuePath(ledgerPathFrom(process.argv));
  const session = homeSeatSessionOrExit();
  const agents = readAgents(defaultRun, { session });
  const sender = resolveSender(defaultRun, process.env.HERDR_WORKSPACE_ID, session);
  process.exit(promptOrQueue({ run: defaultRun, label, text, agents, path: queue, stance, sender, session }));
}

const USAGE_MESSAGE = "usage: pnpm run prompt:session <label> \"<text>\"   (or text on stdin)\n";

/** @param args the command-line arguments after the program name */
function commandOrder(args: string[]): { stance: Stance; label: string; text: string; } {
  const parsed = parseStance(args);
  if ("refusal" in parsed && parsed.refusal) refuseAndExit(parsed.refusal);
  const { stance, rest: operands } = parsed as { stance: Stance; rest: string[] };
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
  } catch (err) {
    return exitRefusing(err);
  }
}

/**
 * Says a {@link SeatSessionRefusal} and ends the command with `EXIT.REFUSED`; anything else was not expected, and is thrown on.
 * @param err the thrown value
 */
function exitRefusing(err: unknown): never {
  if (!(err instanceof SeatSessionRefusal)) throw err;
  process.stderr.write(`${err.message}\n`);
  return process.exit(EXIT.REFUSED);
}

/**
 * {@link deliverOrQueue}, and the order's class in the failure ledger (#4452) once it has gone: every order that was queued or delivered, whoever sent it. A refused order
 * (`EXIT.REFUSED`) is recorded nowhere, as it is in no queue. `ledger` and `now` are for a test.
 * @param order the order to deliver, with its ledger and time when a test supplies them
 */
export function promptOrQueue(order: PromptOrder & { ledger?: LedgerIo; now?: number }): number {
  const { ledger = {}, now = Date.now(), ...delivery } = order;
  const code = deliverOrQueue(delivery);
  if (code !== EXIT.REFUSED) recordOrder(order.path, { label: order.label, text: order.text, sender: order.sender, now, io: ledger });
  return code;
}

/**
 * Delivers the order when its seat is between tasks, and queues it otherwise. An FYI to a lead seat is held before that check, because waking an idle lead seat is the cost an FYI declaration exists to refuse.
 * There is no depth gate on this path, because a seat between tasks takes the order now and joins no pile.
 * A reviewer's tree is re-pointed here, because the reviewer's sandbox cannot move its own tree, and only on this idle path: a reviewer mid-turn keeps its files.
 * A prompt refused after the seat was judged idle is queued, because the seat went to work in between; a refused clear is not, because the text already went and queueing it would deliver it twice.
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
  const typedLive = live && takesChatWhileBusy(label, agents);
  const why = typingRefusal({ label, agents, typedLive, allowance });
  if (why) return queueOrLose({ label, text, why, agents, path, stance, sender });
  if (typedLive) return promptLive({ run, label, text, agents, path, stance, sender, clock, session });
  return promptDirect({ run, label, text, agents, path, stance, sender, sleep, checkout, contextRoot, clock, session });
}

function promptDirect({ run, label, text, agents, path, stance, sender, sleep, checkout, contextRoot, clock, session }: PromptOrder): number {
  const { prompt } = repointedForReviewer({ session: label, prompt: text }, checkout);
  const { action, report } = promptWithContext(run, { label, text: prompt }, { sender, sleep, contextRoot, clock, session });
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
function typingRefusal({ label, agents, typedLive, allowance }: { label: string; agents: PromptOrder["agents"]; typedLive: boolean; allowance: (label: string) => string | null; }): string | null {
  return (typedLive ? null : promptable(label, agents)) ?? allowance(label);
}

/**
 * The production allowance read: the account's pause as recorded in `stateDir`, which the tick owns and writes, else the seat's own word, asked through
 * `run`, in herdr's `session` (`org` by default). Nothing is read until a seat is asked about.
 */
export function allowanceRead(run: PromptOrder["run"], stateDir: string, { session }: SessionOption = {}): (label: string) => string | null {
  return (label) => allowanceRefusal(pausedNow(Date.now(), { dir: stateDir }), (seat) => unavailableReason(seat, { run, session }))(label);
}

/** Whether `label` is a seat of {@link LIVE_SEATS} that `agents` reports working: a `blocked` or `unknown` one is refused and queued as any seat is. */
const takesChatWhileBusy = (label: string, agents: PromptOrder["agents"]): boolean =>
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
 * THE REFUSAL PATH, WHICH IS NOW A WRITE. Returns the exit code, and reports on stderr either way.
 *
 * `wake.ts`'s `deliver` has handled this case since #912: a busy target means the order is simply not
 * written to the ledger, and the next tick offers it again. This path had no equivalent -- it printed and
 * exited, and that was the end of the order -- so the routing rule's *"the author of a draft prompts its
 * parity reviewer the moment the PR opens"* was satisfiable only when the reviewer happened to be idle at
 * that moment. Measured 2026-09-22 on draft #1963: three refusals in 4m37s, no trace of any of them.
 *
 * WHAT IT DOES NOT DO IS RETRY, and `wake.ts`'s handoff section carries why at length: the refusal is
 * load-bearing, because a standing seat is CLEARED first and a retry that wins the race wipes the work it
 * interrupted (a per-row instance is not cleared, #2483, so for one the retry is only a second copy). The gate
 * delivers when the gate judges the session free.
 *
 * AND IT IS ALSO WHERE AN ORDER CAN BE REFUSED THE QUEUE (#2167). {@link deepQueueRefusal} runs between
 * the two refusals above: the name is checked first, because a typo is an author error whatever the depth
 * is, and the depth second, because a report joining a stalled inbox is not a message at all.
 *
 * THE ORDER IS WRITTEN WITH ITS DECLARATION (#2222): `stance` says whether the sender declared it a
 * decision, an FYI, or nothing, and the queue entry records the first as `decision: true`. The author is
 * told what was recorded ({@link stanceNote}), including when it was the default.
 *
 * THE ENTRY CARRIES ITS SENDER (#2344): the asker is known only at this call, so the queued `prompt` is
 * {@link attributed} text and the gate's later delivery names who asked. `sender` is `null` when unknown.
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
export function queueOrLose({ label, text, why, agents, path, stance = STANCE.UNDECLARED, sender = null }: {
        label: string; text: string; why: string; agents: { label: string; status: string; }[] | null;
        path: string; stance?: Stance; sender?: string | null;
    }): number {
  const queued = appendOrder({ label, text, why, agents, path, stance, sender });
  if ("code" in queued) return queued.code;
  process.stderr.write(queuedWarning({ id: queued.entry.id, label, why }));
  process.stderr.write(stanceNote(stance));
  process.stderr.write(queueDepthNote(label, path));
  return EXIT.QUEUED;
}

function queuedWarning({ id, label, why }: { id: string; label: string; why: string; }): string {
  return `NOT PROMPTED NOW: ${why}.\n`
    + `QUEUED ${id} -- the next \`pnpm run work:tick\` delivers it to "${label}" once the gate judges `
    + "that session between tasks. DO NOT RETRY: a retry that lands the instant it goes idle is a second "
    + "copy, and for a standing seat whose previous order was NOT recent, which is cleared first, it also wipes whatever it was "
    + "working on (a per-row instance -- a spawned `worker-<n>`, a `reviewer-<n>` -- is never cleared, and a seat whose previous order "
    + "was under 30 minutes ago is kept or compacted, not cleared).\n";
}

/**
 * THE SHARED HALF OF QUEUEING: refuse a name the org does not know, refuse a pile that is too deep, write the entry. Returns the entry, or the exit code
 * of a refusal that has already been printed -- so the two callers differ only in what they SAY about a queued order.
 * The depth is refused before the write, because a refusal after it would leave the order on the queue it was refused for joining.
 *
 * @param order `fyi` marks an entry {@link holdFyi} wrote, for the tick to hold
 * @param order.label the string
 * @param order.text the string
 * @param order.why the string
 * @param order.agents the list of object with `label`, `status` or literal
 * @param order.path the string
 * @param order.stance the Stance
 * @param order.sender the string or literal
 * @param order.fyi `fyi` marks an entry {@link holdFyi} wrote, for the tick to hold
 */
function appendOrder({ label, text, why, agents, path, stance, sender, fyi = false }: {
        label: string; text: string; why: string; agents: { label: string; status: string; }[] | null;
        path: string; stance: Stance; sender: string | null; fyi?: boolean;
    }): { entry: { id: string; }; } | { code: number; } {
  const decision = stance === STANCE.DECISION;
  const refusal = queueRefusalOf({ label, text, why, agents, path, decision });
  if (refusal !== null) {
    process.stderr.write(refusal);
    return { code: EXIT.REFUSED };
  }
  return writeQueued({ label, text, why, path, sender, decision, fyi });
}

function queueRefusalOf({ label, text, why, agents, path, decision }: { label: string; text: string; why: string; agents: { label: string; status: string; }[] | null; path: string; decision: boolean; }): string | null {
  if (!queueable(label, agents)) return `${NOT_QUEUED_PREFIX}${why}. Nothing will retry this -- a name the org `
      + "does not know is an author error, not a busy session. Fix the name and run it again.\n";
  return deepQueueRefusal(queueDepth(label, path).mine, { label, text, decision });
}

function writeQueued({ label, text, why, path, sender, decision, fyi }: { label: string; text: string; why: string; path: string; sender: string | null; decision: boolean; fyi: boolean; }): { entry: { id: string; }; } | { code: number; } {
  try {
    return { entry: queueHandoff(path, { session: label, prompt: attributed(text, sender), decision, fyi }) };
  } catch (err) {
    process.stderr.write(`NOT PROMPTED, AND NOT QUEUED: ${why}; and the queue at ${path} could not be `
      + `written (${String((err as any)?.message ?? err).split("\n")[0].slice(0, 120)}). `
      + "THIS ORDER IS LOST -- nothing else holds a copy. Send it again.\n");
    return { code: EXIT.REFUSED };
  }
}

/**
 * CAN THE GATE OUTLAST THIS REFUSAL, or is it one only the author can fix?
 *
 * THE WHOLE VALUE OF THE QUEUE IS THAT IT DELIVERS WITHOUT ANYONE WATCHING, which is exactly why a
 * misaddressed order must never reach it: `"reviewr"` is not a session that will be free later, it is a
 * typo, and queueing it would hold an order nobody is waiting for until `HANDOFF_STALE_MS` names it two
 * hours from now. An author who is still at the terminal can fix that in one second.
 *
 * Everything else queues, INCLUDING a failed roster read. `agents === null` is "could not ask herdr",
 * not "no such session" -- the target may be perfectly fine and the next tick can ask again, so the
 * order survives. Queueing on a refusal we could not classify errs toward the order existing somewhere,
 * which is this file's whole subject.
 *
 * @param label the seat the order is for
 * @param agents the roster read from herdr, or null when it could not be read
 */
export function queueable(label: string, agents: { label: string; status: string; }[] | null): boolean {
  if (agents === null) return true;
  return agents.some((a) => a.label === label);
}

/**
 * AN FYI TO A LEAD SEAT IS QUEUED WHETHER OR NOT THE SEAT IS IDLE, and never wakes or clears it (chairman, 2026-10-04, #3562): it waits for the seat's
 * next real order -- a declared decision, a row order, a gate cause -- rides in it, and is dropped if it is still waiting after {@link FYI_STALE_MS}.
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
export function holdFyi({ label, text, agents, path, stance, sender }: { label: string; text: string; agents: { label: string; status: string; }[] | null; path: string; stance: Stance; sender: string | null; }): number {
  const why = `an order that declares no decision never wakes or clears "${label}"`;
  const queued = appendOrder({ label, text, why, agents, path, stance, sender, fyi: true });
  if ("code" in queued) return queued.code;
  process.stderr.write(`HELD ${queued.entry.id} -- ${why}. It rides in "${label}"'s next real order (a \`${DECISION_FLAG}\` order, a row order, a gate cause) and `
    + `is DROPPED if none comes within ${Math.round(FYI_STALE_MS / 3_600_000)}h. If this needs an answer, send it again with ${DECISION_FLAG} -- the same words are the same order, `
    + "so it is not queued twice; if it can go on a row, write it there.\n");
  process.stderr.write(stanceNote(stance));
  process.stderr.write(queueDepthNote(label, path));
  return EXIT.QUEUED;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
