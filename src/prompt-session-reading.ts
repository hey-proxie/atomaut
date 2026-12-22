/**
 * Split out of `src/prompt-session.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: CONTEXT_WORDS, DECISION_FLAG, DEEP_QUEUE, EXIT, FYI_FLAG, NEEDS_DECISION_FLAG, NOT_QUEUED_PREFIX, PROMPT_REFUSED_PREFIX, STANCE, attributed, clearThenPrompt, deepQueueRefusal, deliveredText, exitRefusing, failureLedgerPath, homeSeatSessionOrExit, overtakenNote, promptWithContext, queueDepth, queueDepthNote, queueable, typePrompt. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { dirname } from "node:path";
import { prepareContext } from "./ticket-mode/seat-prompt/context-reset.ts";
import { handoffBacklog, waitedFor } from "./ticket-mode/seat-prompt/handoff-queue.ts";
import { addressed } from "./ticket-mode/seat-prompt/delivered-text.ts";
import { CONTEXT_ACTION } from "./ticket-mode/seat-prompt/context-window.ts";
import { herdrAgentName, ORG_SESSION } from "./herdr-agents.ts";
import { homeSeatSession, SeatSessionRefusal } from "./seat-session.ts";
import { attempt } from "./lib/attempt.ts";
import { readHandoffs } from "./ticket-mode/seat-prompt/handoff-queue.ts";
import { ANSWER_PREFIX } from "./project-vocabulary.ts";
import { FAILURE_LEDGER_FILE } from "./failure-ledger.ts";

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

/** What `prompt:session` tells its sender the window now is, per {@link CONTEXT_ACTION} (#3440): said of THIS delivery, never of the seat's kind. */
export const CONTEXT_WORDS = Object.freeze({
  [CONTEXT_ACTION.KEPT]: "context kept (not cleared)",
  [CONTEXT_ACTION.COMPACTED]: "context compacted (not cleared; a summary of the window remains)",
  [CONTEXT_ACTION.CLEARED]: "on a cleared context",
});

/** {@link homeSeatSession}, or the command's refusal (nothing is typed into a session that is only guessed). */
export function homeSeatSessionOrExit(): string {
  try {
    return homeSeatSession();
  } catch (err) {
    return exitRefusing(err);
  }
}

/** Says a {@link SeatSessionRefusal} and ends the command with `EXIT.REFUSED`; anything else was not expected, and is thrown on. */
function exitRefusing(err: unknown): never {
  if (!(err instanceof SeatSessionRefusal)) throw err;
  process.stderr.write(`${err.message}\n`);
  return process.exit(EXIT.REFUSED);
}

/**
 * What a live order adds when orders queued before it are still to reach `label`: it overtakes them, and the seat must not take them for newer. An FYI
 * asks nothing and is not counted; a queue at `path` that cannot be read adds nothing.
 */
export function overtakenNote(label: string, path: string): string {
  const read = attempt(() => readHandoffs(path).filter((entry) => entry.session === label && !entry.fyi).length);
  if (!read.ok || read.value === 0) return "";
  return `\n\n(${read.value} order(s) queued for you before this one have not reached you yet. They arrive later, and are older than this.)`;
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
 * @returns
 */
export function promptWithContext(run: (args: string[]) => string, label: string, text: string, { sender = null, sleep, contextRoot, sessions, clock, session = ORG_SESSION }: Parameters<typeof clearThenPrompt>[3] = {}): { action: string; report: string | null; } {
  const { action, refusal } = prepareContext(run, label, { sleep, contextRoot, sessions, clock, session });
  const followUp = action !== CONTEXT_ACTION.CLEARED;
  const refused = typePrompt({ run, session, label }, () => deliveredText(label, text, sender, { followUp, context: action }));
  if (refused !== null) return { action, report: refused };
  // THE TIME IS WRITTEN ONLY ONCE THE PROMPT LANDED (#3440): the next order's keep-or-clear reads it.
  clock?.recordOrder(label);
  // A REFUSED CLEAR IS NOT A REFUSED PROMPT (`clearContext`'s own rule): the text went, on a context that
  // is more expensive than it should be, and saying so is strictly better than silence.
  return { action, report: refusal };
}

/**
 * Builds the text with `prompt` and submits it to the seat `label`, in herdr's `session`, through `run`. Returns {@link PROMPT_REFUSED_PREFIX} and the first line of what was
 * thrown when it did not go, else `null`.
 */
export function typePrompt({ run, session, label }: { run: (args: string[]) => string; session: string; label: string; }, prompt: () => string): string | null {
  try {
    run(["--session", session, "agent", "prompt", herdrAgentName(label), prompt()]);
    return null;
  } catch (err: any) {
    return `${PROMPT_REFUSED_PREFIX}${String(err?.message ?? err).split("\n")[0].slice(0, 120)}`;
  }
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
 * @param text @param {string | null} sender
 * @returns
 */
export function attributed(text: string, sender: string | null): string {
  const from = sender
    ? `\`${sender}\` (reply by messaging that session, or on the row)`
    : "a caller `prompt:session` could not identify (no workspace id, or one herdr does not list) -- "
      + "do not assume it was any particular session";
  return `Sent to you by ${from}, through \`prompt:session\`:\n\n${text}`;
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
 * @param label @param {string} path @returns {string}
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
 * @param label @param {string} path
 * @returns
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
 * @param label @param {{label: string, status: string}[] | null} agents
 * @returns
 */
export function queueable(label: string, agents: { label: string; status: string; }[] | null): boolean {
  if (agents === null) return true;
  return agents.some((a) => a.label === label);
}

/** Where an order's class is recorded, beside the queue as the direct record is (the gate's recorders write `<stateDir>/failure-ledger`, and the queue lives in that directory). */
export function failureLedgerPath(queuePath: string): string {
  return `${dirname(queuePath)}/${FAILURE_LEDGER_FILE}`;
}
