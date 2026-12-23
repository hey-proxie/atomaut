// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: pnpm run prompt:session <label> "<text>"   (text may also come on stdin)
import { pathToFileURL } from "node:url";
import { realpathSync, readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname } from "node:path";

import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { herdrRun } from "./herdr-agents.ts";
import { prepareContext } from "./ticket-mode/seat-prompt/context-reset.ts";
import { handoffBacklog, waitedFor } from "./ticket-mode/seat-prompt/handoff-queue.ts";
import { addressed } from "./ticket-mode/seat-prompt/delivered-text.ts";
import { orderClockIn } from "./ticket-mode/seat-prompt/order-clock.ts";
import { CONTEXT_ACTION } from "./ticket-mode/seat-prompt/context-window.ts";
import { herdrAgentName, ORG_SESSION, readAgents, type SessionOption } from "./herdr-agents.ts";
import { homeSeatSession, SeatSessionRefusal } from "./seat/seat-session.ts";
import { allowanceRefusal, pausedNow, unavailableReason } from "./ticket-mode/seat-prompt/seat-allowance.ts";
import { promptable } from "./ticket-mode/seat-prompt/seat-delivery.ts";
export { promptable } from "./ticket-mode/seat-prompt/seat-delivery.ts";
import { attempt } from "./lib/attempt.ts";
import { queueHandoff, handoffQueuePath, ledgerPathFrom, readHandoffs, isLeadSeat, FYI_STALE_MS } from "./ticket-mode/seat-prompt/handoff-queue.ts";
import { repointedForReviewer } from "./reviewer/reviewer-gate-sync.ts";
import { ANSWER_PREFIX } from "./project-vocabulary.ts";
import { FAILURE_LEDGER_FILE, UNCLASSIFIED_KIND, UNIDENTIFIED_CALLER_KIND, recordFailure } from "./failure-ledger.ts";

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

const SESSION_NAME_SHAPE = /^[a-z][a-z0-9-]*$/;

/** The seats that take a chat message while working (HEY-69, {@link promptable}). Its whole job is the chat, so a message that waits for its turn to end is late. */
export const LIVE_SEATS: readonly string[] = Object.freeze(["liaison"]);

/** Prefix on {@link clearThenPrompt}'s return value when the PROMPT ITSELF failed -- the order never
 * reached the session, unlike a refused clear (text still went, just on a bloated context). A caller that
 * needs to tell "delivered anyway" apart from "never delivered" matches this rather than re-deriving it. */
export const PROMPT_REFUSED_PREFIX = "prompt refused: ";

/**
 * Prepare the window, then prompt -- {@link prepareContext} decides: a standing seat is cleared unless its previous order was recent
 * (#3440), a per-row instance or a persistent seat keeps its context and may instead be `/compact`ed over threshold (#2483/#2688/#3415).
 * Returns what was done to the window and what to report (`null` when the prompt landed).
 *
 * THE PROMPT IS {@link deliveredText}: clearing strips everything the session knew, so what it wakes to
 * must say who it is and who asked. `sender` is `null` (the default) for a caller that is not a known
 * session -- a systemd unit such as the nightly firing is named as unidentified, never guessed.
 *
 * @param run how herdr is called
 * @param label the seat the text goes to
 * @param text what is submitted to the seat
 * @param [options] `clock` is the seat's last-order record and the time (#3440); `sleep` is
 *   the clear's settle ({@link prepareContext}): real by default, injected only by a test that is not about
 *   the delay (#2546); `contextRoot` is the compact check's transcript root (#2688), and `sessions` the roster
 *   a persistent seat is read from (#3415), both the same way; `session` is the herdr session the seat lives in, `org` by default (HEY-103)
 * @param options.sender `sender` is `null` (the default) for a caller that is not a known session -- a systemd unit such as the nightly firing is named as unidentified, never guessed.
 * @param options.sleep `sleep` is the clear's settle ({@link prepareContext}): real by default, injected only by a test that is not about the delay (#2546)
 * @param options.contextRoot `contextRoot` is the compact check's transcript root (#2688), and `sessions` the roster a persistent seat is read from (#3415), both the same way
 * @param options.sessions `contextRoot` is the compact check's transcript root (#2688), and `sessions` the roster a persistent seat is read from (#3415), both the same way
 * @param options.clock `clock` is the seat's last-order record and the time (#3440)
 * @param options.session `session` is the herdr session the seat lives in, `org` by default (HEY-103)
 */
export function clearThenPrompt(run: (args: string[]) => string, label: string, text: string, options: {
    sender?: string | null; sleep?: (ms: number) => void; contextRoot?: string; sessions?: string | URL;
    clock?: import("./ticket-mode/seat-prompt/order-clock.ts").OrderClock; session?: string;
} = {}) {
  return promptWithContext(run, label, text, options).report;
}

/**
 * HOW MANY ORDERS ALREADY WAITING FOR ONE TARGET MAKES THE NEXT ONE A ROW WRITE INSTEAD (#2167).
 *
 * TEN, AND THE MEASUREMENT PICKED IT rather than roundness. Read on the agent host 2026-09-23T15:03Z:
 * 60 pending orders, **55 of them for `product-manager`**, the oldest about eight hours old -- and every
 * other session in the org at 2 or fewer. So the observed traffic is bimodal: ordinary authoring, which
 * never exceeded 2, and one inbox that had stopped draining. Ten sits five times above the first and a
 * fifth of the way to the second, which is the widest gap the data offers: no ordinary author meets it,
 * and a stalling inbox meets it long before eight hours have accumulated.
 *
 * **A STARTING POINT, NOT A RULING**, and the row that asked for it says so in those words. Moving it is
 * this one line; what should not move without a measurement is the SHAPE -- a threshold picked from the
 * gap between two populations rather than from what looks tidy.
 */
export const DEEP_QUEUE = 10;

/**
 * THE SENDER'S DECLARATION, AND THE ONLY PLACE IT CAN COME FROM (#2222). Whether an order asks its reader
 * for an answer is known to whoever wrote it and computable by nobody else: on the delivery that filed
 * the row, 22 of the 30 orders that OPENED as a routine report also asked for a decision, so a classifier
 * on the text is wrong in the dangerous direction. It is declared here, recorded on the queue entry, and
 * surfaced in the bundle header ({@link decisionHeader} in `wake.ts`).
 *
 * It does NOT replace `answer:<session>`. Where a row exists the label stays the answer -- it found 8 of
 * 8 on that delivery. This is for the ask with no row to put it on: a constant to ratify, a policy
 * question, a cross-row ruling.
 */
export const DECISION_FLAG = "--decision";

/** Declares that this order asks for no answer. Also the DEFAULT, so it changes nothing -- it exists so
 * a sender can say so on purpose, and so `--decision --fyi` can be refused as the contradiction it is. */
export const FYI_FLAG = "--fyi";

/** The spelling #2167 shipped, for the same declaration: it exempts a decision from
 * {@link deepQueueRefusal}. It is kept as an ALIAS rather than removed -- the rules file tells authors to
 * type it -- so one declaration does both jobs and there is no second way to say the same thing. */
export const NEEDS_DECISION_FLAG = "--needs-decision";

export type Stance = "decision" | "fyi" | "undeclared" | "order";
/**
 * `ORDER` (#3562) IS FOR A PROGRAMMATIC CALLER ONLY, with no flag: a real order that asks for no answer. It wakes its seat as a decision does, but it is
 * not exempt from the deep-queue refusal, which `converse.ts` relies on to reroute the chairman's message when the liaison's inbox is full. A CLI
 * author who types no flag is UNDECLARED, which reads as an FYI.
 * @type {{DECISION: "decision", FYI: "fyi", UNDECLARED: "undeclared", ORDER: "order"}}
 */
export const STANCE: { DECISION: "decision"; FYI: "fyi"; UNDECLARED: "undeclared"; ORDER: "order"; } = { DECISION: "decision", FYI: "fyi", UNDECLARED: "undeclared", ORDER: "order" };

/** Prefix on {@link deepQueueRefusal}'s message. Shared with {@link queueOrLose}'s unknown-session
 * refusal deliberately: both mean the same thing to a script reading stderr -- nothing holds this. */
export const NOT_QUEUED_PREFIX = "NOT PROMPTED, AND NOT QUEUED: ";

/** The record of what was DELIVERED, beside {@link queueHandoff}'s record of what is WAITING (#2500). */
export const DIRECT_RECORD_FILE = "prompt-session-direct";

/** How much of the order a direct record keeps: enough to tell which order it was, not a second copy of it. */
const DIRECT_RECORD_PROMPT_CHARS = 300;

/** `Class: main-red`, alone on a line. A kebab-case key only: the key becomes a ledger field, and anything else is not a class. */
const CLASS_TOKEN = /^[ \t]*Class:[ \t]*([a-z0-9][a-z0-9-]*)[ \t]*$/im;

/**
 * The order's identity in the ledger: the addressee, when, and a digest of the text, so two orders to one session are two events and the text itself is not copied.
 * @param label the seat the order is for
 * @param text the order's text, which is hashed and not copied
 * @param now the time the order was recorded, in milliseconds
 */
const orderRef = (label: string, text: string, now: number): string => `${label}/${now}-${createHash("sha1").update(text).digest("hex").slice(0, 8)}`;

type LedgerIo = { append?: typeof appendFileSync; report?: (line: string) => void };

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
 *          checkout?: import("./wake.ts").CheckoutDeps, contextRoot?: string, clock?: import("./wake.ts").OrderClock}} order
 *   `live` types it into a working seat of {@link LIVE_SEATS} (HEY-69), `clock` is the seat's last-order record, beside the queue by default (#3440), and `contextRoot` the transcript root it is read against; `sleep` is the clear's settle, passed to {@link clearThenPrompt} (#2546); `checkout` is {@link repointedForReviewer}'s seams
 * @returns {number}
 */
type PromptOrder = {
        run: (args: string[]) => string; label: string; text: string; agents: { label: string; status: string; }[] | null;
        path: string; stance: Stance; sender: string | null; sleep?: (ms: number) => void;
        checkout?: import("./ticket-mode/reviewer-gate/review-checkout.ts").CheckoutDeps; contextRoot?: string; clock?: import("./ticket-mode/seat-prompt/order-clock.ts").OrderClock;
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
    entry: import.meta.url, command: "node packages/agent-org/src/prompt-session.ts" });
  const parsed = parseStance(process.argv.slice(2));
  if ("refusal" in parsed && parsed.refusal) {
    process.stderr.write(parsed.refusal);
    process.exit(EXIT.REFUSED);
  }
  const { stance, rest: operands } = parsed as { stance: Stance; rest: string[] };
  const [label, ...rest] = operands;
  const text = rest.join(" ") || readFileSync(0, "utf8").trim();
  if (!label || !text) {
    process.stderr.write("usage: pnpm run prompt:session <label> \"<text>\"   (or text on stdin)\n");
    process.exit(EXIT.REFUSED);
  }
  const queue = handoffQueuePath(ledgerPathFrom(process.argv));
  const session = homeSeatSessionOrExit();
  const agents = readAgents(defaultRun, { session });
  const sender = resolveSender(defaultRun, process.env.HERDR_WORKSPACE_ID, session);
  process.exit(promptOrQueue({ run: defaultRun, label, text, agents, path: queue, stance, sender, session }));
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

  const { prompt } = repointedForReviewer({ session: label, prompt: text }, checkout);
  const { action, report } = promptWithContext(run, label, prompt, { sender, sleep, contextRoot, clock, session });
  if (report?.startsWith(PROMPT_REFUSED_PREFIX)) {
    return queueOrLose({ label, text, why: report, agents, path, stance, sender });
  }
  recordDirectDelivery(path, { label, text, sender, cleared: action === CONTEXT_ACTION.CLEARED && !report, decision: stance === STANCE.DECISION });
  if (report) {
    process.stderr.write(`${report}\n`);
    return EXIT.REFUSED;
  }
  process.stdout.write(`PROMPTED ${label}, ${(CONTEXT_WORDS as Record<string, string>)[action]}\n`);
  return EXIT.OK;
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
  return (label) => allowanceRefusal(pausedNow(Date.now(), stateDir), (seat) => unavailableReason(seat, { run, session }))(label);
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
  const refusal = typePrompt({ run, session, label }, () => `${deliveredText(label, text, sender, { followUp: true })}${overtakenNote(label, path)}`);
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
 * Builds the text with `prompt` and submits it to the seat `label`, in herdr's `session`, through `run`. Returns {@link PROMPT_REFUSED_PREFIX} and the first line of what was
 * thrown when it did not go, else `null`.
 */
function typePrompt({ run, session, label }: { run: (args: string[]) => string; session: string; label: string; }, prompt: () => string): string | null {
  try {
    run(["--session", session, "agent", "prompt", herdrAgentName(label), prompt()]);
    return null;
  } catch (err: any) {
    return `${PROMPT_REFUSED_PREFIX}${String(err?.message ?? err).split("\n")[0].slice(0, 120)}`;
  }
}

/**
 * {@link clearThenPrompt} AND WHAT IT DID TO THE WINDOW (#3440), for a caller that SAYS what happened to its own sender: `action` is a
 * {@link CONTEXT_ACTION} value, `report` is `clearThenPrompt`'s return. Same arguments.
 * @param run how herdr is called
 * @param label the seat the text goes to
 * @param text what is submitted to the seat
 * @param [options] its `session` is the herdr session the seat lives in, `org` by default
 * @param options.sender the sender
 * @param options.sleep the sleep
 * @param options.contextRoot the contextRoot
 * @param options.sessions the sessions
 * @param options.clock the clock
 * @param options.session its `session` is the herdr session the seat lives in, `org` by default
 *
 * It clears the seat first, because a raw herdr prompt skips the clear `wake.ts` applies, so a standing seat's context grows across unrelated topics. A re-prompt about the same draft is the one case for the raw call, since it keeps the reviewer's context.
 * The time is written only once the prompt landed, because the next order's keep-or-clear reads it. A refused clear is reported without failing the prompt, because the text already went on a context that is more expensive than it should be.
 */
export function promptWithContext(run: (args: string[]) => string, label: string, text: string, { sender = null, sleep, contextRoot, sessions, clock, session = ORG_SESSION }: Parameters<typeof clearThenPrompt>[3] = {}): { action: string; report: string | null; } {
  const { action, refusal } = prepareContext(run, label, { sleep, contextRoot, sessions, clock, session });
  const followUp = action !== CONTEXT_ACTION.CLEARED;
  const refused = typePrompt({ run, session, label }, () => deliveredText(label, text, sender, { followUp, context: action }));
  if (refused !== null) return { action, report: refused };
  clock?.recordOrder(label);
  return { action, report: refusal };
}

/**
 * THE TEXT THE CLEARED SESSION RECEIVES: `wake.ts`'s `addressed`, the ONE function, around the asker and
 * the order. A second wrapper here would be a second place for the autonomy clause to drift (#2344).
 *
 * A SESSION NOT CLEARED FIRST is a per-row instance mid-row (#2483), whose window already holds the first-contact preamble, so
 * `followUp` gives it the one-line header instead (#2538); a standing seat, cleared, gets the whole of it.
 *
 * @param label the seat the text is delivered to
 * @param text the one-line header or the standing seat's whole text
 * @param sender the session that asked, `null` for one that is not a known session
 * @param [how] `context` is what {@link prepareContext} did to the window (#3440)
 * @param how.followUp A SESSION NOT CLEARED FIRST is a per-row instance mid-row (#2483), whose window already holds the first-contact preamble, so `followUp` gives it the one-line header instead (#2538)
 * @param how.context `context` is what {@link prepareContext} did to the window (#3440)
 */
export function deliveredText(label: string, text: string, sender: string | null, { followUp = false, context }: { followUp?: boolean; context?: string; } = {}) {
  return addressed({ session: label, prompt: attributed(text, sender) }, label, { followUp, context });
}

/**
 * PURE. The order's text with WHO ASKED in front of it -- said as what it is when nobody can be named.
 *
 * THE SENDER TRAVELS IN THE TEXT, and that is what makes the queued path the same order as the direct
 * one: the queue entry's `prompt` is this string, so the gate later delivers it through `addressed` with
 * the asker still on it. Recording it anywhere the delivery does not read would be this defect one hop
 * later.
 *
 * @param text the order's text
 * @param sender the session that asked, or null for one that is not a known session
 */
export function attributed(text: string, sender: string | null): string {
  const from = sender
    ? `\`${sender}\` (reply by messaging that session, or on the row)`
    : "a caller `prompt:session` could not identify (no workspace id, or one herdr does not list) -- "
      + "do not assume it was any particular session";
  return `Sent to you by ${from}, through \`prompt:session\`:\n\n${text}`;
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
  const { entry } = queued;
  process.stderr.write(`NOT PROMPTED NOW: ${why}.\n`
    + `QUEUED ${entry.id} -- the next \`pnpm run work:tick\` delivers it to "${label}" once the gate judges `
    + "that session between tasks. DO NOT RETRY: a retry that lands the instant it goes idle is a second "
    + "copy, and for a standing seat whose previous order was NOT recent, which is cleared first, it also wipes whatever it was "
    + "working on (a per-row instance -- a spawned `worker-<n>`, a `reviewer-<n>` -- is never cleared, and a seat whose previous order "
    + "was under 30 minutes ago is kept or compacted, not cleared).\n");
  process.stderr.write(stanceNote(stance));
  process.stderr.write(queueDepthNote(label, path));
  return EXIT.QUEUED;
}

/**
 * PURE. What the author is told the queue recorded -- the DEFAULT INCLUDED, so it is stated, never silent.
 *
 * A DECISION IS ASKED TO NAME WHAT CLEARS IT (SHOULD, not must). A conclusion that changes what happens
 * next belongs in a field, and the reader of a bundle triages by the header line and then has to act: a
 * row to label `answer:<session>`, or "reply on #928". Where a row exists the label is the answer and
 * this order is the pointer to it, which is why this only advises and refuses nothing.
 *
 * @param stance the sender's declaration
 */
export function stanceNote(stance: Stance): string {
  if (stance === STANCE.DECISION) {
    return "DECLARED DECISION -- recorded on the queue entry, so the bundle header lists this order. "
      + `Say in the text WHAT CLEARS IT: a row to label \`${ANSWER_PREFIX}<session>\`, or "reply on #928". Where a `
      + "row exists, the label is the answer and this order only points at it.\n";
  }
  if (stance === STANCE.FYI) return "DECLARED FYI -- recorded: this order asks for no answer.\n";
  if (stance === STANCE.ORDER) return "A REAL ORDER, NOT AN FYI -- recorded: it wakes its seat, and asks for no answer.\n";
  return `NO DECLARATION, SO THIS IS RECORDED AS FYI (the default). If it asks for an answer, send it `
    + `again with ${DECISION_FLAG} -- the same words are the same order, so it is not queued twice.\n`;
}

/**
 * WHAT THIS ORDER IS JOINING -- said to the author, at the one moment they can still act on it (#2102).
 *
 * `QUEUED <id>` is true and tells the author nothing about whether anyone will ever read it. On
 * 2026-09-23 the same line was printed to fifty-seven successive authors, each of whom was correctly told
 * their order was held and none of whom was told that it was fifty-seventh in a queue whose oldest entry
 * had been waiting ten hours. The tick reports the same backlog to the org ({@link backlogReport}); this
 * reports it to the only person who can still choose to put the thing on the row instead.
 *
 * A FAILED READ IS A DIAGNOSTIC, NEVER A FAILURE. The order is already on disk by the time this runs, so
 * the exit code is settled -- and `readHandoffs` throws on a malformed line by design. Letting that
 * throw would turn a queued order into a crash and send the author back to retrying, which is the one
 * thing this command tells them not to do.
 *
 * @param label the seat whose queue is read
 * @param path the handoff queue's file
 */
export function queueDepthNote(label: string, path: string): string {
  const { mine, unreadable } = queueDepth(label, path);
  if (unreadable !== undefined) {
    return `(could not read ${path} back to say how deep "${label}"'s queue is: ${unreadable}. Your order `
      + "is written; this note is not.)\n";
  }
  if (!mine || mine.waiting <= 1) return "";
  return `QUEUE DEPTH: this is order ${mine.waiting} waiting for "${label}", and the oldest has waited `
    + `${waitedFor(mine.oldestMs)}. A deep queue means that session is never between tasks, so it is not `
    + "reading its inbox -- if this order needs an answer, put it on the row where the org can see it "
    + `(\`${ANSWER_PREFIX}<session>\`, a \`blocked-by\` edge, or the row body) rather than only here.\n`;
}

/**
 * WHAT IS ALREADY WAITING FOR ONE TARGET, or why that could not be answered.
 *
 * TWO CALLERS, ONE READ, AND THEY WANT OPPOSITE THINGS FROM A FAILURE. {@link queueDepthNote} runs AFTER
 * the write and degrades to a diagnostic; {@link deepQueueRefusal} runs BEFORE it and must not refuse an
 * order on a depth it could not measure. Returning the failure rather than throwing it is what lets each
 * decide that for itself -- and an `unreadable` that is a STRING rather than a thrown error is also why
 * neither of them has an empty `catch`.
 *
 * @param label the seat whose queue is read
 * @param path the handoff queue's file
 */
export function queueDepth(label: string, path: string): {
    mine?: {
        session: string; waiting: number; oldestMs: number; stale: number;
        decisions: number;
    };
    unreadable?: string;
} {
  try {
    return { mine: handoffBacklog(readHandoffs(path)).find((b) => b.session === label) };
  } catch (err) {
    return { unreadable: String((err as any)?.message ?? err).split("\n")[0].slice(0, 120) };
  }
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
  if (!queueable(label, agents)) {
    process.stderr.write(`${NOT_QUEUED_PREFIX}${why}. Nothing will retry this -- a name the org `
      + "does not know is an author error, not a busy session. Fix the name and run it again.\n");
    return { code: EXIT.REFUSED };
  }
  const tooDeep = deepQueueRefusal(queueDepth(label, path).mine, { label, text, decision });
  if (tooDeep) {
    process.stderr.write(tooDeep);
    return { code: EXIT.REFUSED };
  }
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
 * PURE. A REPORT THAT NEEDS NO DECISION IS A ROW WRITE, NOT AN ORDER -- so refuse it the queue (#2167).
 *
 * {@link queueDepthNote} above tells an author what they joined; it changed no outcome, and on the day it
 * shipped the queue still reached 60 orders with 55 for one session. A note is advice at the end of a
 * command that has already succeeded, and the measured behaviour is that authors read it and carried on.
 * THIS IS THE SAME FACT MOVED IN FRONT OF THE WRITE, where it decides instead of informs.
 *
 * ## Why a refusal rather than delivering faster
 *
 * Delivery CLEARS its target first, so a larger or more eager delivery wipes work in progress -- the
 * defect #912 fixed and the reason `deliver()` refuses a second order to a session it already woke this
 * tick. Capacity cannot come from the delivery path. It comes from not sending what a row can carry.
 *
 * ## The escape hatch is the whole design, not a concession to it
 *
 * Without {@link DECISION_FLAG} this is a mute button on the one inbox that must never be muted: a
 * stop-the-line, a ruling, a question whose answer changes what somebody does next are exactly the orders
 * a deep queue must still accept, and they are the orders a deep queue makes most urgent. The flag costs
 * the author one declaration and is not checked -- it cannot be. What it buys is that the DEFAULT stopped
 * being "add it to the pile".
 *
 * @param mine
 *   what is already waiting for the target, or `undefined` for a queue this target is not in
 * @param order the order being judged
 * @param order.label the seat it is for
 * @param order.text the order's text, printed back in the refusal
 * @param order.decision whether the sender declared a decision
 * @returns the refusal to print, or `null` when this order may queue
 */
export function deepQueueRefusal(mine: { session: string; waiting: number; oldestMs: number; stale: number; } | undefined, { label, text, decision }: { label: string; text: string; decision: boolean; }): string | null {
  if (decision) return null;
  if (!mine || mine.waiting < DEEP_QUEUE) return null;
  return `${NOT_QUEUED_PREFIX}"${label}" already has ${mine.waiting} order(s) waiting and the oldest has `
    + `waited ${waitedFor(mine.oldestMs)}. Yours would be number ${mine.waiting + 1}. An order is `
    + "delivered only when the gate judges its target BETWEEN TASKS, so a queue this deep is a session "
    + "that is not reading its inbox at all -- joining it is not sending a message.\n"
    + "REMEDY -- WRITE IT ON THE ROW. A completion, a claim report, a merge close-out needs no decision: "
    + "the comment plus the label change IS the report, it costs no turn, and it is there exactly when "
    + "its reader next acts on that row (`.claude/rules/agent-practices.md`, *Routing -- who reads "
    + "what*).\n"
    + "IF IT NEEDS A DECISION -- a ruling, a stop-the-line, a question whose answer changes what somebody "
    + `does next -- re-run with ${DECISION_FLAG} (or ${NEEDS_DECISION_FLAG}, the same declaration) `
    + "and it queues at any depth.\n"
    + "YOUR REPORT, UNCHANGED, so this refusal does not swallow it -- the text may have come on stdin and "
    + `exist nowhere else:\n${text}\n`;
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

/**
 * APPEND ONE LINE SAYING AN ORDER WENT STRAIGHT TO AN IDLE SESSION (#2500). Returns whether it was written.
 *
 * Only the queued path used to leave a record, so an order that WAS sent read as one that never was: #2494
 * grepped the ledger for a reviewer's prompts, found none, and took nobody-asked from a file that was
 * silent by construction. The receiver's own transcript was the only witness, and it is swept.
 *
 * A SEPARATE FILE, NEVER A LINE IN THE QUEUE. A line shaped like a queue entry (`id`, `session`, `prompt`,
 * `queuedAt`) would be read by `readHandoffs` as an order still waiting and delivered AGAIN, and a
 * per-PR reviewer or spawned engineer is cleared before every order (#2483), so the second delivery wipes
 * the work the first started.
 *
 * A FAILED APPEND DOES NOT FAIL THE DELIVERY: the order has gone, and reporting it lost would send the
 * author back to retrying, which #1966 says never to do. The loss of the record is one stderr line.
 *
 * @param queuePath the handoff queue's path; the record lands in its directory
 * `decision` IS THE SENDER'S DECLARATION AT THE MOMENT OF DELIVERY (#3562): a line written before it existed has none, and a reading of how many wakes and clears
 * an FYI caused could only be bounded from above by every direct delivery to a lead seat. Absent is "not recorded", never "an FYI".
 *
 * `live` marks an order typed into a working seat (HEY-69), and is left out of every other line.
 *
 * @param order the line to record
 * @param order.label the seat the order went to
 * @param order.text the order's text, of which only its first characters are kept
 * @param order.sender the session that asked, or null
 * @param order.cleared whether the seat's context was cleared before the prompt
 * @param order.decision whether the sender declared a decision
 * @param order.live true when the order was typed into a working seat
 * @param order.now the time the order was sent, in milliseconds
 */
export function recordDirectDelivery(queuePath: string, { label, text, sender, cleared, decision, live, now = Date.now() }: { label: string; text: string; sender: string | null; cleared: boolean; decision?: boolean; live?: boolean; now?: number; }): boolean {
  const path = directRecordPath(queuePath);
  const line = { session: label, sender, sentAt: now, prompt: text.slice(0, DIRECT_RECORD_PROMPT_CHARS), cleared, decision, live };
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(line)}\n`);
    return true;
  } catch (err: any) {
    process.stderr.write(`the order to ${label} WAS delivered, but its record could not be written to ${path} `
      + `(${String(err?.message ?? err).split("\n")[0].slice(0, 120)}). Do not send it again.\n`);
    return false;
  }
}

/**
 * @param queuePath the handoff queue's path
 */
export function directRecordPath(queuePath: string): string {
  return `${dirname(queuePath)}/${DIRECT_RECORD_FILE}`;
}

/**
 * Record an order that was queued or delivered. NEVER THROWS and never changes the exit code: a refused append is one stderr line (`recordFailure` reports it), and the order has gone.
 * (There is no `chairman-correction` here: the host runs every session as one uid and carries no root-owned file naming the chairman, so nothing an agent cannot write authenticates a caller; see `FAILURE_KINDS`.)
 * @param queuePath the handoff queue's path, beside which the ledger lives
 * @param order the order that was queued or delivered
 * @param order.label the seat it is for
 * @param order.text the order's text
 * @param order.sender the session that asked, or null
 * @param order.now the time the order was recorded, in milliseconds
 * @param order.io where the ledger is written, replaced by a test
 */
function recordOrder(queuePath: string, { label, text, sender, now, io }: { label: string; text: string; sender: string | null; now: number; io: LedgerIo }): void {
  const ref = orderRef(label, text, now);
  for (const classKey of orderKeys(text, sender)) recordFailure({ logPath: failureLedgerPath(queuePath), classKey, ref, now, ...io });
}

/**
 * The ledger keys an order is recorded under: its class, and `unidentified-caller-order` when {@link resolveSender} found no session (the measurable proxy for a chairman-session correction).
 * @param text the order's text, read for its class
 * @param sender the session that asked, or null
 */
export function orderKeys(text: string, sender: string | null): string[] {
  return sender === null ? [orderClass(text), UNIDENTIFIED_CALLER_KIND] : [orderClass(text)];
}

/**
 * PURE. The class the order declares, or `unclassified` (#4452). THE TOKEN IS THE SENDER'S WORD AND NOTHING MORE: `chairman-correction` is a key for a caller AUTHENTICATED as the
 * chairman, so an order that names it (or any other seeded key it has no business choosing for itself) is `unclassified`, not that. Identity is never self-declared.
 * @param text the order's text, read for its class token
 */
export function orderClass(text: string): string {
  const key = CLASS_TOKEN.exec(text)?.[1];
  return key === undefined || key === "chairman-correction" || key === UNIDENTIFIED_CALLER_KIND ? UNCLASSIFIED_KIND : key;
}

/**
 * Where an order's class is recorded, beside the queue as the direct record is (the gate's recorders write `<stateDir>/failure-ledger`, and the queue lives in that directory).
 * @param queuePath the handoff queue's file, whose directory holds the ledger
 */
export function failureLedgerPath(queuePath: string): string {
  return `${dirname(queuePath)}/${FAILURE_LEDGER_FILE}`;
}

/**
 * PURE. Split the declaration off the arguments -- and NEVER LEAVE A FLAG IN THE TEXT.
 *
 * `rest.join(" ")` is the order's text, and its id hashes that text, so a flag left in it would be typed
 * at the reader AND make the same order sent with and without the flag queue twice. That matters most
 * for the declaration: an author who adds `--decision` when re-sending must not thereby send a SECOND
 * order.
 *
 * BOTH FLAGS AT ONCE IS REFUSED, not resolved: an order cannot be both, and picking one for the sender
 * would be inferring the thing this row exists to stop inferring.
 *
 * @param args the command-line arguments after the program name
 */
export function parseStance(args: readonly string[]): { stance: Stance; rest: string[]; refusal?: undefined; } | { refusal: string; } {
  const asks = args.some((a) => a === DECISION_FLAG || a === NEEDS_DECISION_FLAG);
  const fyi = args.includes(FYI_FLAG);
  if (asks && fyi) {
    return { refusal: `${DECISION_FLAG} and ${FYI_FLAG} contradict each other: this order either asks its `
      + "reader for an answer or it does not. Pick one -- nothing else can know which.\n" };
  }
  const flags = [DECISION_FLAG, FYI_FLAG, NEEDS_DECISION_FLAG];
  const rest = args.filter((a) => !a.startsWith("--ledger=") && !flags.includes(a));
  return { stance: asks ? STANCE.DECISION : fyi ? STANCE.FYI : STANCE.UNDECLARED, rest };
}

/**
 * Who is calling, resolved from `HERDR_WORKSPACE_ID` against herdr. A failed read is an unknown sender,
 * not a failed prompt: the order is worth delivering with its asker unnamed.
 *
 * @param run how herdr is called
 * @param workspaceId the caller's HERDR_WORKSPACE_ID, or undefined
 * @param session the herdr session the workspace list is asked in, `org` by default
 */
export function resolveSender(run: (args: string[]) => string, workspaceId: string | undefined, session: string = ORG_SESSION): string | null {
  if (!workspaceId) return null;
  try {
    return senderName(JSON.parse(run(["--session", session, "workspace", "list"]))?.result?.workspaces,
      workspaceId);
  } catch {
    return null;
  }
}

/**
 * PURE. The session name of the caller, from herdr's own workspace list -- or `null` when it is not there.
 *
 * `null` IS "UNKNOWN", NEVER A GUESS. A caller with no `HERDR_WORKSPACE_ID` (a systemd unit, a person's
 * shell) or one herdr does not list is not any session, and naming it as one -- the nearest, the last to
 * prompt -- would send the reader's reply to somebody who never asked. `workspace_id` and `label` are on
 * every entry herdr returns, so no roster of our own is kept to drift from it.
 *
 * A LABEL IS CHOSEN BY WHOEVER CREATES THE WORKSPACE, so one that is not shaped like a session name is unknown
 * too (#3060): a workspace labelled `chairman via Telegram` must not read as the chairman, whose queued messages
 * (#2909) carry exactly that sender. Every real label is a bare role or `<role>-<key>-<n>`, lowercase with hyphens.
 *
 * @param workspaces `result.workspaces` from `herdr workspace list`
 * @param workspaceId the caller's HERDR_WORKSPACE_ID, or undefined
 */
export function senderName(workspaces: unknown, workspaceId: string | undefined): string | null {
  if (!workspaceId || !Array.isArray(workspaces)) return null;
  const found = workspaces.find((w) => String(w?.workspace_id ?? "") === workspaceId);
  const label = String(found?.label ?? "");
  return SESSION_NAME_SHAPE.test(label) ? label : null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
