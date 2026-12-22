// command: pnpm run prompt:session <label> "<text>"   (text may also come on stdin)
//
// PROMPT A SESSION THE WAY THE GATE DOES: CLEARED FIRST.
//
// `wake.ts` clears a session's context before every order it delivers, and its own comment carries the
// measurement -- 690k -> 37k input tokens on a real session, an 18x cut, written after a day that spent
// 786M input tokens against 782k output and 7% of a weekly allowance while very little shipped.
//
// BUT THE GATE IS NOT THE ONLY THING THAT PROMPTS. `.claude/rules/agent-practices.md` tells the author of
// a draft to prompt its parity reviewer directly, and spelled the raw call:
//
//     herdr --session org agent prompt reviewer "Draft #<n> (odd) ..."
//
// which reaches herdr WITHOUT passing through `wake.ts`, and therefore without the clear. Measured
// 2026-09-19 on a real `reviewer` transcript: six reviews in one unbroken session -- #1765, #1767, #1769,
// #1771, #1775, #1777 -- of which only #1765 arrived through the gate. The session carried 2.29M cached
// input tokens and had auto-compacted at least once. FIVE OF THE SIX PROMPTS WERE THE DOCUMENTED PATH,
// and one of those five was the chairman following the same documented pattern.
//
// So this is not a new mechanism. It is the SAME mechanism, given a name an author can be told to use,
// because "remember to clear first" is the kind of instruction this repository has repeatedly proved it
// cannot keep by habit -- which is what `clearContext`'s own comment already says about the rule it
// mechanised.
//
// THE RAW `herdr` CALL IS STILL RIGHT sometimes, and this does not remove it: a re-prompt about the SAME
// draft after a push wants the reviewer's existing context, not a floor. This command is for the first
// prompt about a topic, which is the "unrelated topic" the clear rule is actually about.
import { pathToFileURL } from "node:url";
import { realpathSync, readFileSync, appendFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname } from "node:path";

import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { herdrRun } from "./herdr-agents.ts";
import { orderClockIn } from "./ticket-mode/seat-prompt/order-clock.ts";
import { CONTEXT_ACTION } from "./ticket-mode/seat-prompt/context-window.ts";
import { ORG_SESSION, readAgents, type SessionOption } from "./herdr-agents.ts";
import { allowanceRefusal, pausedNow, unavailableReason } from "./ticket-mode/seat-prompt/seat-allowance.ts";
import { promptable } from "./ticket-mode/seat-prompt/seat-delivery.ts";
export { promptable } from "./ticket-mode/seat-prompt/seat-delivery.ts";
import {
  queueHandoff, handoffQueuePath, ledgerPathFrom, isLeadSeat, FYI_STALE_MS,
} from "./ticket-mode/seat-prompt/handoff-queue.ts";
import { repointedForReviewer } from "./reviewer-gate-sync.ts";
// #2619 (child 3d of #69): the `answer:` prefix these two advisory notes name, moved to the project's
// declared vocabulary.
import { ANSWER_PREFIX } from "./project-vocabulary.ts";
import { UNCLASSIFIED_KIND, UNIDENTIFIED_CALLER_KIND, recordFailure } from "./failure-ledger.ts";
import { CONTEXT_WORDS, DECISION_FLAG, EXIT, FYI_FLAG, NEEDS_DECISION_FLAG, NOT_QUEUED_PREFIX, PROMPT_REFUSED_PREFIX, STANCE, attributed, deepQueueRefusal, deliveredText, failureLedgerPath, homeSeatSessionOrExit, overtakenNote, promptWithContext, queueDepth, queueDepthNote, queueable, typePrompt } from "./prompt-session-reading.ts";
export { DECISION_FLAG, DEEP_QUEUE, EXIT, FYI_FLAG, NEEDS_DECISION_FLAG, NOT_QUEUED_PREFIX, PROMPT_REFUSED_PREFIX, STANCE, attributed, clearThenPrompt, deepQueueRefusal, deliveredText, failureLedgerPath, promptWithContext, queueDepth, queueDepthNote, queueable } from "./prompt-session-reading.ts";

/** herdr, one call, as `prompt:session` runs it. Exported so `converse.ts` can hand `promptOrQueue` the same runner without spawning anything itself (the no-executor scan bounds that). */
export const defaultRun = (args: string[]) => herdrRun(args);

const SESSION_NAME_SHAPE = /^[a-z][a-z0-9-]*$/;

/** The seats that take a chat message while working (HEY-69, {@link promptable}). Its whole job is the chat, so a message that waits for its turn to end is late. */
export const LIVE_SEATS: readonly string[] = Object.freeze(["liaison"]);

export type Stance = "decision" | "fyi" | "undeclared" | "order";

/** The record of what was DELIVERED, beside {@link queueHandoff}'s record of what is WAITING (#2500). */
export const DIRECT_RECORD_FILE = "prompt-session-direct";

/** How much of the order a direct record keeps: enough to tell which order it was, not a second copy of it. */
const DIRECT_RECORD_PROMPT_CHARS = 300;

/** `Class: main-red`, alone on a line. A kebab-case key only: the key becomes a ledger field, and anything else is not a class. */
const CLASS_TOKEN = /^[ \t]*Class:[ \t]*([a-z0-9][a-z0-9-]*)[ \t]*$/im;

/** The order's identity in the ledger: the addressee, when, and a digest of the text, so two orders to one session are two events and the text itself is not copied. */
const orderRef = (label: string, text: string, now: number): string => `${label}/${now}-${createHash("sha1").update(text).digest("hex").slice(0, 8)}`;

type LedgerIo = { append?: typeof appendFileSync; report?: (line: string) => void };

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

function main() {
  // `--ledger` IS READ, THOUGH NOT BY THIS FILE. It names the ledger whose DIRECTORY holds the handoff
  // queue, so it must mean here exactly what it means to `wake.ts` -- `ledgerPathFrom` is the one
  // definition both use. Accepting it is what lets a test, or an operator on a second org, point both
  // halves of the queue at the same place.
  refuseUnknownFlags(["--ledger", DECISION_FLAG, FYI_FLAG, NEEDS_DECISION_FLAG], {
    entry: import.meta.url, command: "node packages/agent-org/src/prompt-session.ts" });
  // NO FLAG IS PART OF THE PROMPT -- `parseStance` strips them, and its comment carries why.
  const parsed = parseStance(process.argv.slice(2));
  if ("refusal" in parsed && parsed.refusal) {
    process.stderr.write(parsed.refusal);
    process.exit(EXIT.REFUSED);
  }
  const { stance, rest: operands } = parsed as { stance: Stance; rest: string[] };
  const [label, ...rest] = operands;
  // STDIN IS THE DEFAULT FOR THE TEXT, because a prompt that names a PR contains backticks and quotes,
  // and passing that through a shell argument is how a `gh pr comment` in this repo once ran as command
  // substitution inside the very message it was quoting.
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

/**
 * {@link deliverOrQueue}, and the order's class in the failure ledger (#4452) once it has gone: every order that was queued or delivered, whoever sent it. A refused order
 * (`EXIT.REFUSED`) is recorded nowhere, as it is in no queue. `ledger` and `now` are for a test.
 */
export function promptOrQueue(order: PromptOrder & { ledger?: LedgerIo; now?: number }): number {
  const { ledger = {}, now = Date.now(), ...delivery } = order;
  const code = deliverOrQueue(delivery);
  if (code !== EXIT.REFUSED) recordOrder(order.path, { label: order.label, text: order.text, sender: order.sender, now, io: ledger });
  return code;
}

function deliverOrQueue({ run, label, text, agents, path, stance, sender, sleep, checkout, contextRoot, clock = orderClockIn(`${dirname(path)}/last-order`), live = false, session = ORG_SESSION,
  allowance = allowanceRead(run, dirname(path), { session }) }: PromptOrder): number {
  // BEFORE `promptable`, because an FYI is held for an IDLE seat too: waking it is the cost this declaration exists to refuse (#3562). A name the org does
  // not know is still refused first, inside `holdFyi`, as for any queued order.
  const leadFyi = (stance === STANCE.FYI || stance === STANCE.UNDECLARED) && isLeadSeat(label);
  if (leadFyi) return holdFyi({ label, text, agents, path, stance, sender });
  const typedLive = live && takesChatWhileBusy(label, agents);
  const why = typingRefusal({ label, agents, typedLive, allowance });
  if (why) return queueOrLose({ label, text, why, agents, path, stance, sender });
  if (typedLive) return promptLive({ run, label, text, agents, path, stance, sender, clock, session });

  // NO DEPTH GATE ON THIS PATH, AND THE ASYMMETRY IS THE POINT. `promptable` said the target is between
  // tasks, so this order is DELIVERED rather than queued: it joins nothing, and a session that is idle is
  // a session whose queue the next tick will drain. The refusal is about JOINING A PILE, not about the
  // pile existing.
  // A REVIEWER'S TREE IS RE-POINTED WITH THE RE-REVIEW REQUEST, NOT LEFT AT THE HEAD IT WAS SPAWNED AT (#2771): this call is the
  // one the routing rule tells an author to make after a push, and the reviewer's sandbox cannot move its own tree. Only here, on
  // the idle path: a reviewer mid-turn keeps its files, and a QUEUED order moves nothing here (see `repointedForReviewer` for what the tick does with one).
  const { prompt } = repointedForReviewer({ session: label, prompt: text }, checkout);
  const { action, report } = promptWithContext(run, label, prompt, { sender, sleep, contextRoot, clock, session });
  // A PROMPT REFUSED AT THE LAST MOMENT IS THE SAME LOSS ONE STEP LATER. `promptable` said idle and herdr
  // said no, which means the session went to work in between -- the race the queue exists for. A refused
  // CLEAR is not this: the text went, on a bloated context, and re-queueing it would deliver it twice.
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
 * @returns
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
 * @param stance @returns {string}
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
 * THE SHARED HALF OF QUEUEING: refuse a name the org does not know, refuse a pile that is too deep, write the entry. Returns the entry, or the exit code
 * of a refusal that has already been printed -- so the two callers differ only in what they SAY about a queued order.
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
 * @returns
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
  // BEFORE THE WRITE, DELIBERATELY. Refusing after the append would leave the order on the queue it was
  // refused for joining, which is the one outcome the row that asked for this ruled out by name.
  const tooDeep = deepQueueRefusal(queueDepth(label, path).mine, { label, text, decision });
  if (tooDeep) {
    process.stderr.write(tooDeep);
    return { code: EXIT.REFUSED };
  }
  try {
    return { entry: queueHandoff(path, { session: label, prompt: attributed(text, sender), decision, fyi }) };
  } catch (err) {
    // THE ONE CASE WHERE AN ORDER REALLY IS LOST, so it is the loudest line this file can print.
    process.stderr.write(`NOT PROMPTED, AND NOT QUEUED: ${why}; and the queue at ${path} could not be `
      + `written (${String((err as any)?.message ?? err).split("\n")[0].slice(0, 120)}). `
      + "THIS ORDER IS LOST -- nothing else holds a copy. Send it again.\n");
    return { code: EXIT.REFUSED };
  }
}

/**
 * AN FYI TO A LEAD SEAT IS QUEUED WHETHER OR NOT THE SEAT IS IDLE, and never wakes or clears it (chairman, 2026-10-04, #3562): it waits for the seat's
 * next real order -- a declared decision, a row order, a gate cause -- rides in it, and is dropped if it is still waiting after {@link FYI_STALE_MS}.
 * The sender is told exactly that, because "QUEUED" alone is the line an author reads as "it will be delivered soon" and then asks again.
 *
 * @returns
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
 * @returns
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

/** @param queuePath the handoff queue's path @returns {string} */
export function directRecordPath(queuePath: string): string {
  return `${dirname(queuePath)}/${DIRECT_RECORD_FILE}`;
}

/**
 * Record an order that was queued or delivered. NEVER THROWS and never changes the exit code: a refused append is one stderr line (`recordFailure` reports it), and the order has gone.
 * (There is no `chairman-correction` here: the host runs every session as one uid and carries no root-owned file naming the chairman, so nothing an agent cannot write authenticates a caller; see `FAILURE_KINDS`.)
 */
function recordOrder(queuePath: string, { label, text, sender, now, io }: { label: string; text: string; sender: string | null; now: number; io: LedgerIo }): void {
  const ref = orderRef(label, text, now);
  for (const classKey of orderKeys(text, sender)) recordFailure({ logPath: failureLedgerPath(queuePath), classKey, ref, now, ...io });
}

/** The ledger keys an order is recorded under: its class, and `unidentified-caller-order` when {@link resolveSender} found no session (the measurable proxy for a chairman-session correction). */
export function orderKeys(text: string, sender: string | null): string[] {
  return sender === null ? [orderClass(text), UNIDENTIFIED_CALLER_KIND] : [orderClass(text)];
}

/**
 * PURE. The class the order declares, or `unclassified` (#4452). THE TOKEN IS THE SENDER'S WORD AND NOTHING MORE: `chairman-correction` is a key for a caller AUTHENTICATED as the
 * chairman, so an order that names it (or any other seeded key it has no business choosing for itself) is `unclassified`, not that. Identity is never self-declared.
 */
export function orderClass(text: string): string {
  const key = CLASS_TOKEN.exec(text)?.[1];
  return key === undefined || key === "chairman-correction" || key === UNIDENTIFIED_CALLER_KIND ? UNCLASSIFIED_KIND : key;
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
 * @returns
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
 * `session` is the herdr session the workspace list is asked in, `org` by default.
 * @param run @param {string | undefined} workspaceId
 * @returns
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
 * @returns
 */
export function senderName(workspaces: unknown, workspaceId: string | undefined): string | null {
  if (!workspaceId || !Array.isArray(workspaces)) return null;
  const found = workspaces.find((w) => String(w?.workspace_id ?? "") === workspaceId);
  const label = String(found?.label ?? "");
  return SESSION_NAME_SHAPE.test(label) ? label : null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
