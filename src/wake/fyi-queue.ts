import { readFileSync } from "node:fs";
import { readBlockingRecord } from "../blast-tail.ts";
import type { BlockingRecord } from "../blocking-impact.ts";
import { armOf, tripsArmOf } from "../worker-profile.ts";
import type { ReviewTrust } from "../review-trust.ts";
import { stateEntryPath } from "../host-config.ts";
import type { ServedRecord } from "../serve-by-run.ts";
import type { AccountLimit } from "../account-limit.ts";
import type { OrchestratorOneShot } from "../orchestrator-one-shot.ts";
import type { CeoOneShot } from "../ceo-one-shot.ts";
import { firstLine, herdrAgentName, herdrReason, closedNote, ORG_SESSION } from "../herdr-agents.ts";
import { isAbsentReviewerSeat } from "../seat-retire-reset.ts";
import { FYI_STALE_MS, HANDOFF_STALE_MS, declaresDecision, dropHandoffs, isLeadSeat, staleHandoffs } from "./seat-reset.ts";
import { CONTEXT_ACTION, CONTINUATION_ESCALATE_TO, MAX_DELIVERIES, continuationOf, endedSeatLine, engineerStarts, escalatedContinuation, holdsAsFyi, postOutsideVerdictsOf, recordCapped, sleepSync, targetFor, type ClaimOrders, type HostLoad, type LaunchFacts, type OrderClock, whyUnavailable } from "./fyi-delivery-and-limits.ts";
import { spawnEnvironment, startBudgetOf, type ClaimRefused, type ClaimedRow, type SpawnClaimer, type ToolchainGate } from "./pull-request-spawn-orders.ts";
import { type ReviewerDeps } from "./reviewer-tokens-and-checkouts.ts";
import { defaultRun } from "./exit-and-limits.ts";
import { waitedFor } from "../ticket-mode/seat-prompt/handoff-queue.ts";
export { handoffBacklog, waitedFor } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { prepareContext } from "../ticket-mode/seat-prompt/context-reset.ts";
export { CLEAR_SETTLE_MS, clearContext, compactContext, prepareContext } from "../ticket-mode/seat-prompt/context-reset.ts";
import { addressed } from "../ticket-mode/seat-prompt/delivered-text.ts";
export { CONTEXT_PLACEHOLDER, HOST_REPOS, PRIMARY_CHECKOUT, addressed, launchAdvice, spawnedPrompt, trackerRepositoryOf } from "../ticket-mode/seat-prompt/delivered-text.ts";

/**
 * SPLIT THE QUEUE INTO WHAT THIS TICK MAY DELIVER, WHAT STAYS HELD, AND WHAT HAS EXPIRED (#3562).
 *
 * A REAL ORDER IS THE SEAT'S WAKE-UP AND AN FYI IS LUGGAGE ON IT. `deliver` is the unit of a wake and clears a seat's window first, so an FYI that
 * delivered itself paid a whole starting-context write to say nothing was asked. Here the seats that have a real handoff this tick take their
 * FYIs in the same batch; the gate's own orders carry theirs through {@link ridingGateOrders}; every other FYI is `held`, and one past
 * {@link FYI_STALE_MS} is `expired` -- dropped by the caller with a line, never delivered late.
 */
export function foldFyis<T extends {id: string, session: string, queuedAt?: number, decision?: boolean, fyi?: boolean, resume?: boolean}>(handoffs: readonly T[], { now = Date.now(), isLead = isLeadSeat }: { now?: number; isLead?: (label: string) => boolean; } = {}): { deliver: T[]; held: T[]; expired: T[]; } {
  const fyis = handoffs.filter((h) => holdsAsFyi(h, isLead));
  const real = handoffs.filter((h) => !fyis.includes(h));
  const expired = fyis.filter((h) => now - Number(h.queuedAt ?? 0) >= FYI_STALE_MS);
  const live = fyis.filter((h) => !expired.includes(h));
  const waking = new Set(real.map((h) => h.session));
  return { deliver: [...real, ...live.filter((h) => waking.has(h.session))], held: live.filter((h) => !waking.has(h.session)), expired };
}

/**
 * DROP THE EXPIRED FYIs, SAYING SO. `dropHandoffs` appends a retirement and the text stays in the log, so a drop loses nothing a person cannot read back.
 */
export function dropExpiredFyis(expired: readonly { id: string; session: string; prompt: string; queuedAt?: number; }[], queuePath: string, { drop = dropHandoffs, say = (line) => { process.stderr.write(line); }, now = Date.now() }: { drop?: typeof dropHandoffs; say?: (line: string) => void; now?: number; } = {}) {
  if (expired.length === 0) return;
  drop(queuePath, expired.map((f) => f.id));
  for (const fyi of expired) say(expiredFyiLine(fyi, now));
}

/**
 * The line a tick prints for an FYI it dropped unread: which seat, how old, and the opening of what it said, so the author can put it on a row.
 */
export function expiredFyiLine(fyi: { id: string; session: string; prompt: string; queuedAt?: number; }, now: number = Date.now()) {
  const first = fyi.prompt.replace(/\s+/g, " ").slice(0, 100);
  return `DROPPED FYI ${fyi.id} to ${fyi.session}: queued ${waitedFor(now - Number(fyi.queuedAt ?? now))} ago and no real order reached the seat inside `
    + `${Math.round(FYI_STALE_MS / 3_600_000)}h, so it asked nothing and is now stale. It began: "${first}"\n`;
}

/**
 * RETIRE THE FYIs A GATE ORDER CARRIED, once `deliver` has recorded that order as sent. A recipient that is not the addressed seat (`record`'s second
 * argument, #3568's re-route) did not receive what was written to the addressed one, so those FYIs stay held.
 */
export function retireRiddenFyis(ids: readonly string[] | undefined, recipient: string | undefined, queuePath: string, drop: typeof dropHandoffs = dropHandoffs) {
  if (ids === undefined || recipient !== undefined) return;
  drop(queuePath, [...ids]);
}

/** How many bytes of held FYIs ride one gate order: well inside {@link HANDOFF_BATCH_BYTES}, which the order's own text also spends from. */
const FYI_RIDE_BYTES = 16 * 1024;

/**
 * LET THE HELD FYIs RIDE THE GATE'S OWN ORDERS (#3562): each order addressed to a seat that has some takes them, up to {@link FYI_RIDE_BYTES}, and the
 * ids come back keyed by the order's causeKey so the caller retires them only when `deliver` records that order as sent. An order that is refused,
 * deferred or re-routed to a different seat carries nothing away: its FYIs stay held for the next tick.
 */
export function ridingGateOrders<GateOrder extends {session: string, causeKey: string, prompt: string}, F extends {id: string, session: string, prompt: string, queuedAt?: number}>(orders: readonly GateOrder[], held: readonly F[], now: number = Date.now()): { orders: GateOrder[]; rides: Map<string, string[]>; } {
  const rides: Map<string, string[]> = new Map();
  const taken = new Set();
  const carrying = orders.map((order) => {
    const mine = held.filter((f) => f.session === order.session && !taken.has(f.session));
    if (mine.length === 0) return order;
    taken.add(order.session);
    const { take } = fitBatch(mine, FYI_RIDE_BYTES, now);
    rides.set(order.causeKey, take.map((f) => f.id));
    return { ...order, prompt: `${order.prompt}\n\n${fyiSection(take, now)}` };
  });
  return { orders: carrying, rides };
}

/**
 * THE HELD FYIs, AS A SECTION OF THE ORDER THEY RIDE IN. It says they ask nothing and are readings at the moment they were sent, because that is
 * what separates luggage from the order the seat was woken for.
 */
function fyiSection(fyis: readonly { prompt: string; queuedAt?: number; }[], now: number) {
  const items = fyis.map((f, i) => `FYI ${i + 1} (queued ${waitedFor(now - Number(f.queuedAt ?? now))} ago):\n${f.prompt}`);
  return `WAITING FOR YOUR NEXT ORDER, THIS ONE: ${fyis.length} FYI${fyis.length === 1 ? "" : "s"} that asked nothing of you and so did not wake you. `
    + `Each is a reading at the moment it was sent -- re-read anything it names.\n\n${items.join("\n\n")}`;
}

/**
 * The stale-order lines a tick prints -- OVER WHAT IS STILL WAITING, not over what it read.
 *
 * `retired` is what this tick's deliveries carried, and subtracting it is the whole function. `main` used
 * to build these lines from the PRE-delivery list, so an order handed over seconds earlier was announced
 * as *"still not delivered"* -- and with a batch retiring dozens of ids at once that is dozens of false
 * statements per tick, in the one output an operator is meant to trust. Extracted so the subtraction is
 * pinned rather than living in a `main` no test can call.
 */
export function staleReport(handoffs: readonly { id: string; session: string; queuedAt?: number; }[], retired: readonly string[], now: number = Date.now()): string[] {
  const gone = new Set(retired);
  return staleHandoffs(handoffs.filter((h) => !gone.has(h.id)), now)
    .map((h) => `STALE QUEUED ORDER ${h.id} -- written for "${h.session}" over `
      + `${Math.round(HANDOFF_STALE_MS / 3_600_000)}h ago and still not delivered. Nothing drops it; `
      + "check that session exists and is reachable.\n");
}

/**
 * The backlog as the tick says it. EMPTY FOR AN EMPTY QUEUE, which is half of what this is for.
 *
 * A REPORTER THAT ALWAYS PRINTS IS A REPORTER NOBODY READS, and it is also unfalsifiable: the row's own
 * Acceptance asks for the count and the oldest age AND for the control that a quiet queue says nothing,
 * because an emptiness assertion on its own passes against a function that never reports at all (this
 * repo's Assertions rule -- the positive control is `handoffBacklog`'s own non-empty case, pinned beside
 * it).
 *
 * A TARGET THAT DOES NOT EXIST IS NOT A TARGET THAT IS NEVER IDLE (#2459). Given the live `agents`, a row whose
 * session has no workspace says so, and the stalled-inbox warning -- true only of a session that EXISTS -- is
 * replaced by what is true of one that does not. Without `agents` (herdr did not answer) nothing is known
 * about any target, and the report reads as it always did.
 */
export function backlogReport(backlog: readonly {
        session: string; waiting: number; oldestMs: number; stale: number;
        decisions?: number;
    }[], agents: readonly { label: string; }[] | null = null): string[] {
  if (backlog.length === 0) return [];
  const lines = backlog.map((sessionBacklog) => `QUEUE BACKLOG ${sessionBacklog.session}: ${sessionBacklog.waiting} authored order(s) waiting, `
    + `oldest ${waitedFor(sessionBacklog.oldestMs)}`
    + (sessionBacklog.stale > 0 ? `, ${sessionBacklog.stale} over ${Math.round(HANDOFF_STALE_MS / 3_600_000)}h` : "")
    + (sessionBacklog.decisions ? `, ${sessionBacklog.decisions} declared as asking for a decision` : "")
    + (agents !== null && isAbsent(sessionBacklog.session, agents) ? `, NO workspace is labelled "${sessionBacklog.session}"` : "")
    + "\n");
  const worst = backlog[0];
  if (worst.stale === 0) return lines;
  lines.push(agents !== null && isAbsent(worst.session, agents) ? absentAdvice(worst) : stalledInboxAdvice(worst));
  return lines;
}

/**
 * THE ONE THING A COUNT DOES NOT SAY. Delivery is gated on the TARGET being between tasks, so a target
 * that is never between tasks holds its inbox for ever and no amount of ticking changes that. Nothing
 * here is dropped and nothing here is forced -- #1966's measurement is that forcing a delivery into a
 * working session wipes what it was doing -- so the only thing that clears a stalled inbox is that
 * session finishing a turn, or somebody noticing it never does.
 */
function stalledInboxAdvice(worst: { session: string; oldestMs: number; }): string {
  return `QUEUE BACKLOG: "${worst.session}" has held an order for ${waitedFor(worst.oldestMs)}. `
    + "An authored order is delivered only when the gate judges its target BETWEEN TASKS, so a session "
    + "that is never idle never receives one, and nothing here overrides that -- forcing a delivery into "
    + "a working session wipes what it was mid-way through (#1966). If this repeats, that session's "
    + "inbox is not being read: route around it, or stop sending it reports it does not need.\n";
}

/**
 * WHAT IS TRUE OF A SESSION THAT IS NOT THERE: it has no inbox, so nobody is failing to read one. And the order is
 * KEPT, because absent is not ended -- see {@link targetState}.
 */
function absentAdvice(worst: { session: string; oldestMs: number; }): string {
  return `QUEUE BACKLOG: no session is labelled "${worst.session}", so its order (waiting ${waitedFor(worst.oldestMs)}) `
    + "has no addressee -- this is NOT a busy session's unread inbox. It is KEPT rather than dropped, because "
    + "the tick has no record that this session ended: it may be an instance the gate has not started yet "
    + "(a reviewer is started AFTER an order for it can already be queued), or one that was closed without "
    + "a teardown. If it is neither, re-send the order to whoever holds the row it names.\n";
}

// --- #2459: AN ORDER TO A SESSION THAT HAS ENDED HAS NO ADDRESSEE, AND THE QUEUE USED TO KEEP IT FOR EVER ---
//
// Measured 2026-09-25 (#2459): an order for `worker-12` sat 7.1h and the tick said, every time, that a busy
// session's inbox was not being read. `worker-12` had been TORN DOWN -- engineer instances are one per row
// (#2323) -- so there was no inbox, and `route` refused it with `no workspace labelled` on every tick. Keeping
// an order for a session that is busy is right (#1966: forcing a delivery wipes the work it interrupts); a
// session that does not exist has nothing to wipe, and the same rule had been applied to it anyway.
//
// THREE TARGETS, THREE OUTCOMES ({@link targetState}): a session that exists is delivered to when it is between
// tasks, as before; one that ENDED is re-addressed or dropped, with a record, on the first tick that sees it gone;
// and one that is merely ABSENT stays queued, because absent is not ended.

/**
 * The session that wrote an order, from the line `prompt-session` puts in front of every prompt
 * ({@link attributed} in that file), or `null` when the order names nobody.
 */
export function authorOf(prompt: string): string | null {
  const found = /^Sent to you by `([^`]+)`/.exec(prompt);
  return found === null ? null : found[1];
}

/**
 * The reviewer instances' endings, from `reviewer-endings`: one JSON line per instance {@link endFinishedReviewers}
 * closed. A missing file is no endings. A LINE THAT CANNOT BE PARSED IS SKIPPED, the opposite of the spare ledger's
 * rule and for the opposite reason: that file counts failures, so an unreadable line must count against it; this
 * one is EVIDENCE OF AN ENDING, and an unreadable line cannot establish one -- an order is only ever dropped on
 * evidence that was read.
 */
export function readReviewerEndings(path: string, read: typeof readFileSync = readFileSync): { session: string; at: string; }[] {
  let text;
  try {
    text = String(read(path, "utf8"));
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return [];
    throw err;
  }
  return text.split("\n").filter((line) => line.trim() !== "").flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

export function isAbsent(session: string, agents: readonly { label: string; }[]): boolean {
  return session !== "engineers" && !agents.some((a) => a.label === session);
}

/**
 * WHAT RIDES ON TOP OF THE ORDERS, reserved before the first one is charged: `batchedOrder`'s header
 * plus `addressed`'s prefix and autonomy footer.
 *
 * MEASURED 2026-09-23 on a rendered batch: 647 bytes of header and 1,429 of wrapper, 2,076 together.
 * The reserve is roughly double that because both are prose somebody will edit, and prose that grows
 * past its reserve must fail a test rather than an `execFileSync`. `a batch reserves more than the
 * wrapper it actually renders` is that test; this comment is not the guarantee, it is.
 */
export const BATCH_WRAPPER_BYTES = 4 * 1024;

const oldestFirst = (a: { queuedAt?: number; }, b: { queuedAt?: number; }) => Number(a.queuedAt ?? 0) - Number(b.queuedAt ?? 0);

/** The blank line `batchedOrder` joins consecutive orders with -- charged like everything else. */
const ORDER_SEPARATOR_BYTES = 2;

/**
 * THE PLACEHOLDER `addressed` EXPANDS, and the reason the authored text is still not the rendered argv.
 *
 * THE DEFECT THIS CLOSES (second review of #2125, reproduced before fixing). `orderHeading` above had
 * already moved the budget off the authored prompt and onto the heading and the wrapper -- but
 * {@link addressed} does one more thing to the body on its way to `execFileSync`: it substitutes the
 * target's name for every `<you>`, and `work-gate.ts` writes that placeholder into the row orders it
 * queues. `<you>` is five bytes and `worker-capture` is fourteen, so an order that mentions the
 * placeholder a hundred times is charged 900 bytes less than it renders. Reproduced: 3,000 queued
 * `engineers` orders each repeating `<you>` 100 times were charged as fitting and rendered 163,952
 * bytes -- past the 65,536-byte budget AND past the kernel's 131,072-byte ceiling, which is `E2BIG`
 * again from the one direction the first fix did not close.
 */
const YOU_PLACEHOLDER = "<you>";
export const YOU_PLACEHOLDER_BYTES = Buffer.byteLength(YOU_PLACEHOLDER, "utf8");

/**
 * The orders for one target that fit in one delivery, OLDEST FIRST.
 *
 * FIFO IS THE WHOLE POINT. The failure being fixed is an order that waited ten hours; filling a batch
 * with whatever is newest would starve exactly that order for ever while the queue looked like it was
 * draining. The first order is taken WHATEVER ITS SIZE -- a single order bigger than the budget must
 * still be attempted, because skipping it is the starvation this row is about, and if it is bigger than
 * the kernel's ceiling too then herdr refuses it and the refusal is printed, which is a loud failure
 * rather than a silent one.
 *
 * THE BUDGET IS SPENT BEFORE THE LOOP STARTS, by {@link BATCH_WRAPPER_BYTES}, and each order is charged
 * by {@link chargeFor} rather than by its own length. Both exist because budgeting the authored text
 * alone let many small orders render an argv the kernel refuses; see {@link orderHeading}.
 *
 *
 *
 * @param [labelBytes] the width of the name `addressed` will put in this batch's `<you>`;
 *   the default charges no expansion and is for a caller with no target -- see {@link chargeFor}
 */
export function fitBatch<T extends {prompt: string, queuedAt?: number}>(handoffs: readonly T[], budget: number, now: number = Date.now(), labelBytes: number = YOU_PLACEHOLDER_BYTES): { take: T[]; held: T[]; } {
  const queue = [...handoffs].sort(oldestFirst);
  const take: T[] = [];
  let used = BATCH_WRAPPER_BYTES;
  for (const order of queue) {
    const size = chargeFor(order, queue.length, now, labelBytes);
    if (take.length > 0 && used + size > budget) break;
    take.push(order);
    used += size;
  }
  return { take, held: queue.slice(take.length) };
}

/**
 * What one order adds to the rendered delivery: its own bytes AS RENDERED, its heading and its separator.
 *
 * THE HEADING IS CHARGED AT ITS WORST CASE, which is the last position in the longest batch this queue
 * could produce -- `ORDER 1000 of 1000` is four bytes wider than `ORDER 1 of 9`, and the batch's own
 * size is what decides which is written. Over-charging by a few bytes an order costs a long batch its
 * last entry at worst; under-charging costs the delivery, which is the failure above.
 *
 * `labelBytes` IS REQUIRED HERE AND HAS A DEFAULT ON {@link fitBatch}, and the asymmetry is deliberate:
 * a default that charges no expansion is the defect {@link YOU_PLACEHOLDER} records, so the function
 * doing the arithmetic may not have one. `fitBatch`'s default serves a caller with no target to name,
 * and it is safe only because the path that reaches `execFileSync` -- `deliverHandoffs` ->
 * `handoffBatches` -> `fitBatch` -- always supplies the real width, which is itself pinned by a test
 * against the delivered argv rather than by this sentence.
 */
function chargeFor(order: { prompt: string; queuedAt?: number; decision?: boolean; }, queued: number, now: number, labelBytes: number) {
  return Buffer.byteLength(order.prompt, "utf8")
    + expansionBytes(order.prompt, labelBytes)
    + Buffer.byteLength(orderHeading(order, queued - 1, queued, now), "utf8")
    + ORDER_SEPARATOR_BYTES;
}

/**
 * ONE ORDER'S HEADING INSIDE A BATCH -- written by {@link batchedOrder} AND CHARGED BY {@link fitBatch},
 * from this one function so that the two can never disagree about what an order costs.
 *
 * THE DEFECT THIS CLOSES (review of #2125, reproduced before fixing): the budget counted only the
 * AUTHORED prompt, and the heading, the batch header and `addressed`'s wrapper all rode on top of it
 * uncharged. 3,000 valid one-byte orders therefore "fitted" in 64 KiB of authored text and rendered a
 * 165,408-byte argv -- `E2BIG` from the kernel, a herdr refusal, and `deliverHandoffs` retaining every
 * one of them. That is this row's own stall reached from the other side: a queue that cannot drain.
 * The authored text is not what `execFileSync` is handed; the rendered argv is, so the rendered argv is
 * what a budget has to be about.
 *
 * A DECLARED DECISION IS TAGGED HERE AS WELL AS LISTED IN THE HEADER (#2222), so a reader who reaches the
 * order without having read the list still sees what it is. The tag is part of this string, so
 * {@link chargeFor} charges it by construction.
 */
export function orderHeading(order: { prompt: string; queuedAt?: number; decision?: boolean; }, index: number, total: number, now: number) {
  const tag = declaresDecision(order) ? " (DECISION)" : "";
  return `--- ORDER ${index + 1} of ${total}${tag}, queued `
    + `${waitedFor(now - Number(order.queuedAt ?? now))} ago ---\n`;
}

/**
 * What this order GAINS when `addressed` substitutes a name of `labelBytes` for each `<you>`.
 *
 * ZERO WHEN THE NAME IS NO WIDER THAN THE PLACEHOLDER, never negative: a shorter name renders a shorter
 * argv than the charge, and under-spending a budget is safe in the direction that matters. Only growth
 * can reach the kernel.
 */
function expansionBytes(prompt: string, labelBytes: number): number {
  const grown = labelBytes - YOU_PLACEHOLDER_BYTES;
  if (grown <= 0) return 0;
  return (prompt.split(YOU_PLACEHOLDER).length - 1) * grown;
}

/** What an instance's delivery line and ledger line say in place of a clear (#2483). */
export const NO_CLEAR_NOTE = " (no clear)";

/** The wake id a delivery's order header and its ledger line share: `wake:<session>:<epoch ms>`, the trace store's own spelling (#4068). */
export const wakeIdOf = (label: string, at: number) => `wake:${label}:${at}`;

/**
 * A refusal that says the AGENT IS GONE (herdr's `agent_not_found`), as {@link settleAfter} quotes it. Such an order cannot land at all,
 * so it is UNDELIVERED; every other refusal of a context command leaves a session the prompt can still reach.
 */
const AGENT_ABSENT = /agent_not_found/;

// --- #3546: A STARTED AGENT'S FIRST PROMPT IS CONFIRMED SUBMITTED, NOT ASSUMED ---

/**
 * How long a process this tick STARTED may take to report `interactive_ready` before its order is held back, and how long after the
 * prompt it may take to leave `idle` before ONE Enter is sent. Both are 30 s, the chairman's suggestion, and MEASURED against it: on the
 * live org, 2026-10-04, `agent start` returned with `interactive_ready: true` and the prompt took the agent to `working` 0.9 s later
 * (one sample, then the live run recorded on #3546), so 30 s is about thirty times the reading, not a reading itself.
 */
export const READY_BOUND_MS = 30_000;
export const SUBMIT_BOUND_MS = 30_000;

/** After the Enter this gate sent, how long the agent has to leave `idle` before the order is UNDELIVERED. */
export const ENTER_BOUND_MS = 10_000;

/** How often a started agent is re-read while the gate waits on it. */
const START_POLL_MS = 500;

/**
 * THE STATES THAT SAY A PROMPT WAS TAKEN. A prompt typed into the box and never submitted leaves herdr reading `idle` with
 * `state_change_seq` unmoved (measured: typed text, 0.5 s later `idle`, same seq), so "not `idle`" is the observable. A turn that was
 * taken and has already ended reads `done`, which counts: a fast reply must not be mistaken for a lost one.
 */
const PROMPT_TAKEN = new Set(["working", "blocked", "done"]);

/** `deliver`'s options: the seams a caller may replace, on top of the reviewer's own (`Partial<ReviewerDeps>`). */
type DeliverDeps = {
  run?: (args: string[]) => string; record?: (key: string, recipient?: string, options?: { noClear?: boolean; }, at?: number) => void;
  /** agent-org#1392: writes the RESET that ends a capped cause's run when its absent seat is started again (see `isAbsentReviewerSeat`). */
  endRun?: (causeKey: string, at: number) => void;
  /** agent-org#1307: the account's pause for this tick; while it holds, no Claude seat is started, claimed for or prompted, and no `claude -p` run is served. */
  accountPause?: AccountLimit | null;
  serve?: (order: { causeKey: string; }) => ServedRecord | null;
  counts?: Map<string, number>; ineligibleReason?: (label: string) => string | null;
  env?: Record<string, string>; registerSpawn?: (role: string) => void; drained?: readonly string[];
  claimable?: (order: { causeKey: string; startFresh?: boolean; }) => string | null; claimer?: SpawnClaimer; claimRefused?: ClaimRefused; oneShot?: OrchestratorOneShot; ceoOneShot?: CeoOneShot;
  memory?: () => string | null; hostLoad?: () => HostLoad; launch?: LaunchFacts; unavailable?: (label: string) => string | null;
  /** HEY-103: the herdr session a STANDING seat is cleared and prompted in, `org` by default. A process this call starts is started, and polled, in `org`. */
  session?: string;
  sleep?: (ms: number) => void; contextRoot?: string; clock?: OrderClock;
  relane?: { deferredSince: Map<string, number>; now: number; }; goneSeats?: ReadonlyMap<string, string>; now?: () => number;
  claimOrders?: ClaimOrders; toolchain?: ToolchainGate;
  /** agent-org#1348: keeps each live reviewer's token past its margin, every tick; returns the reason each refresh failed, labelled. */
  reviewerRefresh?: (live: { label: string; status: string; }[]) => string[];
} & Partial<ReviewerDeps>;

/**
 * Deliver each order, and say what happened to every one of them.
 *
 * REPORTS BEFORE IT RECORDS. An order is written to the ledger only once herdr has accepted it, so a crash
 * between the two re-wakes rather than losing the wake. Re-waking is visible and costs one turn; losing one
 * is invisible and costs however long until someone notices -- the 2026-09-08 shape.
 *
 *
 *   `resume` (#2470) sends the prompt WITHOUT the `/clear` a standing seat is otherwise given first; `outageNow`
 *   (#2685) is `work-gate.ts`'s reading that GitHub itself refused several of THIS TICK's own reads together
 *
 *
 *
 *   `session` (HEY-103) is the herdr session a standing seat is cleared and prompted in, `org` by default;
 *   `relane` (#3465) is {@link relaneTarget}'s clock and the deferral record: a declared finishing order over the bound goes to a free engineer. Absent, none is re-laned.
 *   `clock` is the standing seats' last-order record and the time ({@link OrderClock}, #3440); absent, no seat's window is kept for
 *   being recent. `sleep` is the clear's settle ({@link clearContext}): real by default, injected only by a test that is not about the delay (#2546);
 *   `contextRoot` is {@link instanceCacheRead}'s transcript root (#2688), real `~/.claude/projects` by default, injected only by a test;
 *   `unavailable` says why a session cannot ANSWER now (`unavailableReason`), and an order to one is refused with that
 *   reason and neither sent nor recorded (#2256); `registerReviewer` is told of every reviewer instance this tick starts (#2401), for the auth detector;
 *   `checkout` and `registry` are the reviewer path's seams (its git, its filesystem, what it has started);
 *   `registerSpawn` is told of every process this tick STARTS, so the teardown can tell an instance that has
 *   not claimed yet from one that finished ({@link endFinishedSpares}); `drained` is the roles the drain holds
 *   back now, which a spawn must not start into; `claimable` is the spawn's precheck ({@link spawnClaimability});
 *   `claimer` claims the row for a spawn before its pane opens ({@link spawnClaimer}); `memory` is the hold
 *   for a host short of memory, asked before either kind of NEW process (#2508); `launch` is what `addressed`
 *   asks about a standing session's worktree; `codexConfig` reads the reviewer's codex config for a keyed reviewer's trust note (#3264);
 *   `now` is the clock that mints each delivery's order id, which `record` receives as `at` (#4068);
 *   `claimOrders` (#4070) is {@link claimOrdersIn}'s record: the arm of every worker this call STARTS is written to it, and the nth repeat order to a live
 *   worker's claim is numbered, logged and, from the {@link MAX_CONTINUATIONS}th on, sent to {@link CONTINUATION_ESCALATE_TO}. Absent, no order is counted or capped
 *
 *   `settled` (#3568) is one line per order addressed to a seat that ended this tick -- DROPPED (derived) or LEFT QUEUED (authored) -- and is not a refusal;
 *   `goneSeats` is every seat the tick found ended, label to the reason, for the next delivery of the same tick
 *   `outaged` (#2685) is `stuck`'s OWN shape -- capped at `MAX_DELIVERIES`, not retried -- for a causeKey work-gate
 *   marked `outageNow`: several of THIS TICK's own reads were refused together, so several causes reaching the cap
 *   in the same run share ONE reason and must not each reach `escalateStuck` as if they were N unrelated stuck rows.
 */
export function deliver(orders: readonly { session: string; causeKey: string; prompt: string; cause?: string; title?: string; replaces?: { branch: string; }[]; resume?: boolean; outageNow?: boolean; startFresh?: boolean; briefRole?: string; trust?: ReviewTrust; }[], agents: { label: string; status: string; }[], roster: string[],
  { run = defaultRun, record, counts, ineligibleReason, env, registerSpawn, drained, claimable, claimer, memory, hostLoad, claimRefused, oneShot, ceoOneShot,
    launch, reviewerEnv, reviewerToken, registerReviewer, checkout, registry, unavailable, sleep, contextRoot, codexConfig, clock, relane, goneSeats, claimOrders, toolchain,
    reviewerRefresh, now = Date.now, serve, accountPause, endRun, session }: DeliverDeps = {}): { sent: string[]; refused: string[]; stuck: string[]; outaged: string[]; settled: string[]; goneSeats: Map<string, string>; tokenFailures: string[]; } {
  const sent = [];
  const refused = [];
  const settled: string[] = [];
  // #3568: A SEAT THAT ENDED -- released earlier in this tick, or refused with `agent_not_found` by herdr -- IS NOT IN `live`, so no order is routed to it and
  // herdr is not called about it again. Its pool orders go to a free engineer, and what is addressed to it BY NAME is settled by {@link endedSeatLine}.
  const gone = new Map(goneSeats ?? []);
  const stuck: string[] = [];
  const outaged: string[] = [];
  const live = agents.filter((a) => !gone.has(a.label)).map((a) => ({ ...a }));
  let spawned = 0;
  // agent-org#1348: THE TICK KEEPS EACH LIVE REVIEWER'S TOKEN PAST ITS MARGIN, here at the top of every tick and not only when an order is delivered, so a
  // reviewer that is running through a quiet stretch does not reach its expiry with nothing refreshing it.
  const tokenFailures = reviewerRefresh?.(agents) ?? [];
  // agent-org#1025: ONLY `agent start` IS TIMED, and only the spawn paths below use this `run`; the context and prompt calls keep the caller's.
  const starts = startBudgetOf(now);
  const spawnRun = starts.timed(run);
  // #1311: THE OUTSIDE VERDICTS ARE POSTED FIRST, from the panes their reviewers wrote, so a verdict is not held behind this tick's other orders. A
  // failure to read them is one line, not a stopped tick: the verdict is posted on a later tick, since the block stays in the pane.
  settled.push(...outsideVerdictLines(registry, run));
  for (const gateOrder of orders) {
    // A REPEAT ORDER TO A LIVE WORKER'S CLAIM IS NUMBERED BEFORE IT IS ROUTED (#4070), and the cap's order is the one that is routed, so everything below reads `order`.
    const continuation = continuationOf(gateOrder, live, roster, claimOrders);
    const order = continuation?.escalated ? escalatedContinuation(gateOrder, continuation) : gateOrder;
    // A CAUSE THAT KEEPS COMING BACK IS NOT A TIMING PROBLEM. Offering it a seventh time would be the
    // silent-retry version of the bug this whole change fixes -- work going nowhere while the log looks
    // busy. Naming it and stopping is the only answer that reaches a person.
    const already = counts?.get(order.causeKey) ?? 0;
    // agent-org#1392: A CAPPED CAUSE WHOSE SEAT IS ABSENT IS STARTED AGAIN, NOT CAPPED. The cap counted deliveries to a seat that is gone, and no
    // run of it can end while the seat is absent. Its RESET is written only when the order is placed (below), so a refused order keeps its count.
    const restart = already >= MAX_DELIVERIES && isAbsentReviewerSeat(order.session, { registry: registry?.() ?? {}, agents });
    if (already >= MAX_DELIVERIES && !restart) {
      recordCapped({ stuck, outaged }, order, already);
      continue;
    }
    // agent-org#904: AN ORDER A RUN SERVED THIS TICK IS NOT PROMPTED TO ITS SEAT. `serve` is the answer `serveOrdersByRun` already holds (a run is asynchronous and this loop is not),
    // and it is absent, or `null` for an order, unless the project set that order's class to `run` and the run APPLIED its decision. The delivery is recorded like any other, so the
    // gate does not derive the cause again for the wake window and the cap above counts it; every other order, and every fallback, goes on to the seat below unchanged.
    // agent-org#1307: WHILE THE ACCOUNT'S PAUSE HOLDS, A RUN IS NOT SERVED EITHER: a `claude -p` decision is a Claude start, and the order is refused below.
    const servedByRun = accountPause ? null : (serve?.(order) ?? null);
    if (servedByRun !== null) {
      record?.(order.causeKey, undefined, undefined, now());
      sent.push(`${order.session} <- ${order.causeKey} (SERVED BY RUN ${servedByRun.runId} at ${servedByRun.tier})`);
      continue;
    }
    const target = targetFor(order, live, roster, { run: spawnRun, spawned, ineligibleReason, env, registerSpawn, drained, startHold: starts.hold,
      claimable, claimer, memory, hostLoad, claimRefused, oneShot, ceoOneShot, reviewerEnv, reviewerToken, registerReviewer, checkout, registry, codexConfig, relane, goneSeats: gone, toolchain, accountPause });
    if ("refusal" in target) {
      const left = endedSeatLine(order, gone);
      if (left === null) refused.push(`${order.causeKey}: ${target.refusal}`); else settled.push(left);
      continue;
    }
    // A SESSION OUT OF ALLOWANCE IS NOT DELIVERED TO (#2256), for the reason a `blocked` one is not: a prompt typed into it
    // is answered by the same limit message, and the ledger would count it as an answer given. Six such counts tripped the
    // breaker overnight 2026-09-23/24 on eleven causes and put two rows in the chairman's inbox for an outage. A process
    // this tick started has a fresh allowance question no transcript can answer yet, so it is not asked.
    const unavailableWhy = whyUnavailable(target, unavailable);
    if (unavailableWhy !== null) {
      refused.push(`${order.causeKey}: ${unavailableWhy}`);
      continue;
    }
    // A PROCESS THAT HAS EXISTED FOR TWO SECONDS HAS NOTHING TO CLEAR, and `/clear` is not free: it is a
    // prompt, a bounded wait and a five-second settle (`CLEAR_SETTLE_MS`) before the order can be typed.
    // Spending that on a session whose context is its own prefix would be paying the standing path's cost
    // to reach a floor the spawn already started at -- which is the whole argument for spawning.
    spawned += engineerStarts(target);
    // CLEARED BEFORE PROMPTED, except a per-row instance (#2483) and a standing lead whose previous order was recent (#3440). See
    // `clearContext` for the measurement and for who is cleared: a standing seat's 500th turn costs ~24x its 10th for identical
    // output, an instance's window is its one row.
    // A RESUME IS NEVER PRECEDED BY A CLEAR (#2470): its whole point is the context the session still has. Sent to a standing seat it
    // would wipe exactly what the interrupted turn had built, and the ledger says so with the same `no-clear` mark an instance's carries.
    const before = contextBefore(order, { run, sleep, contextRoot, clock, target, session });
    if ("undelivered" in before) {
      refused.push(`${order.causeKey}: ${before.undelivered}`);
      noteGoneSeat(live, gone, target.label, before.undelivered);
      continue;
    }
    const { action: context, note } = before;
    const noClear = context !== CONTEXT_ACTION.CLEARED;
    // THE ORDER ID IS THE LEDGER LINE'S OWN TIMESTAMP, minted before the prompt and handed to `record` after it (#4068): the id typed into the
    // header and the id the ledger records for this delivery are one number, so a turn's header joins its line exactly.
    const at = now();
    const failure = promptTarget(order, target, { run, sleep, launch, context, claimer, env, orderId: wakeIdOf(target.label, at), session });
    if (failure !== null) {
      refused.push(`${order.causeKey}: ${failure}`);
      noteGoneSeat(live, gone, target.label, failure);
      continue;
    }
    // Woken agents are working NOW, so a second order in this same tick must not go to the same one. A
    // session this tick STARTED is not in `live` at all, so it is added rather than updated -- without
    // this, the next refused order in the same tick would find that role absent and start a second
    // process under a label herdr has just taken.
    markWorking(live, target.label);
    // THE TIME THIS ORDER LANDED IS WHAT THE NEXT ONE'S KEEP-OR-CLEAR READS (#3440), so it is written only after the prompt did.
    if (!target.profile) clock?.recordOrder(target.label);
    // A POOL ORDER'S RECIPIENT IS RECORDED (#2226): its causeKey names `engineers`, so the ledger alone could
    // not say who was woken, and the only account of a wrong delivery was the recipient's own prose. A NAMED
    // order's recipient is already in its key and is not repeated.
    // A FALLBACK DELIVERY IS RECORDED THE SAME WAY (#2356): the key names the session it was ADDRESSED to.
    // THE RESTART'S RESET COMES BEFORE ITS DELIVERY LINE (#1392): the next tick counts from the reset, not from the seventh delivery.
    if (restart) endRun?.(order.causeKey, at);
    if (record) record(order.causeKey, target.label !== gateOrder.session ? target.label : undefined, { noClear }, at);
    noteClaimOrders(claimOrders, { gateOrder, target, continuation, at });
    // WHETHER A CLEAR WAS SENT IS READABLE (#2483): a STARTED line has no history to clear, a standing seat's
    // line is unchanged, and an instance's says it was left alone -- so the tick log shows no `/clear` to one.
    sent.push(target.profile
      ? `${target.label} <- ${order.causeKey} (STARTED ${target.profile.model}/${target.profile.effort})`
      : `${target.label} <- ${order.causeKey}${noClear ? NO_CLEAR_NOTE : ""}${note === null ? "" : ` [${note}]`}${continuationNote(continuation)}`);
  }
  return { sent, refused, stuck, outaged, settled, goneSeats: gone, tokenFailures };
}

/**
 * WHAT A LANDED DELIVERY WRITES TO THE CLAIM-ORDERS RECORD (#4070): one `continuation` line for a numbered repeat order (claim, cause, number, and who
 * got it), and one `arm` line for a worker this delivery STARTED -- written at the spawn, once, so a report groups by arm without recomputing it. The line carries BOTH
 * arms (`arm`, the calm A/B's, and `tripsArm`, the round-trips A/B's, #4182), so the 2 by 2 is read from one record.
 */
function noteClaimOrders(claimOrders: ClaimOrders | undefined, { gateOrder, target, continuation, at }: {
        gateOrder: { session: string; cause?: string; causeKey: string; }; target: { label: string; profile?: { model?: string; }; claimed?: ClaimedRow; };
        continuation: { claim: string; number: number; } | null; at: number;
    }) {
  if (claimOrders === undefined) return;
  if (continuation !== null) {
    claimOrders.counts.set(continuation.claim, continuation.number);
    claimOrders.append({ kind: "continuation", at, claim: continuation.claim, cause: gateOrder.cause, continuation: continuation.number,
      session: gateOrder.session, to: target.label, causeKey: gateOrder.causeKey });
  }
  if (target.profile !== undefined && target.claimed !== undefined) {
    // `model` (#4630) is what the worker STARTED on, so the escalation reads it from the record and never from the row's label, which a restart does not change.
    claimOrders.append({ kind: "arm", at, session: target.label, row: target.claimed.row, ...(target.claimed.key ? { key: target.claimed.key } : {}), arm: armOf(target.claimed.row),
      tripsArm: tripsArmOf(target.claimed.row), model: target.profile.model });
  }
}

/** The tick-log suffix of a numbered repeat order. */
function continuationNote(continuation: { number: number; escalated: boolean; } | null) {
  if (continuation === null) return "";
  return ` [continuation ${continuation.number}${continuation.escalated ? ` -> ${CONTINUATION_ESCALATE_TO}` : ""}]`;
}

/**
 * Type the order into `target` and, for a process this tick STARTED, make sure it was TAKEN (#3546).
 *
 * A STARTED AGENT IS PROMPTED ONLY ONCE herdr reports it interactive-ready ({@link notReadyWhy}), and the prompt is CONFIRMED by the agent
 * leaving `idle` ({@link untakenWhy}), with one Enter if it did not. Either failure ABANDONS the start ({@link abandonedStart}): the order
 * is UNDELIVERED with the reason, never STARTED. A refused prompt keeps the old behaviour -- the process is left running for the next tick's
 * `route` -- because nothing was typed into it. A standing session or a live instance is prompted exactly as before: it is not new, and its
 * prompt is not the first thing its terminal has been asked.
 *
 *
 *
 * @param how `orderId` is the wake id the follow-up header names (#4068)
 * @returns why the order is UNDELIVERED, or `null` when it landed
 */
export function promptTarget(order: { causeKey: string; session: string; prompt: string; briefRole?: string; }, target: { label: string; profile?: object; claimed?: ClaimedRow; workspace?: string; order?: { prompt: string; }; }, { run, sleep = sleepSync, launch, context, claimer, env, orderId, blocking = () => readBlockingRecord(stateEntryPath("")), session = ORG_SESSION }: {
        run: (args: string[]) => string; sleep?: (ms: number) => void; launch?: LaunchFacts; context: string; session?: string;
        claimer?: SpawnClaimer; env?: Record<string, string>; orderId?: string; blocking?: () => BlockingRecord | null;
    }): string | null {
  const started = target.profile !== undefined;
  const notReady = started ? notReadyWhy(run, target.label, sleep) : null;
  if (notReady !== null) return `${notReady}${abandonedStart(target, { run, claimer, env })}`;
  try {
    run(["--session", session, "agent", "prompt", herdrAgentName(target.label),
      addressed(carriedOrder(order, target), target.label,
        { ...launch, spawned: target.claimed, followUp: isFollowUp(target, context), context, orderId, blocking: blocking(), model: (target.profile as { model?: string } | undefined)?.model,
          // #832: the brief a ONE-SHOT order names; absent on every other order, and `addressed`'s default is then the engineer's, byte for byte.
          briefRole: order.briefRole })]);
  } catch (err) {
    // A STARTED PROCESS IS LEFT RUNNING HERE, and the causeKey is NOT recorded. It is a healthy, idle
    // session under a roster label, so the next tick's `route` offers it this same order by the ordinary
    // path; closing it would throw away a working engineer to tidy up a failed prompt.
    return `herdr refused the prompt to "${target.label}" (${firstLine(err)})`;
  }
  const untaken = started ? untakenWhy(run, target.label, sleep) : null;
  return untaken === null ? null : `${untaken}${abandonedStart(target, { run, claimer, env })}`;
}

/**
 * The order as it is TYPED: a reviewer's carries the sentence naming its verified checkout ({@link withReviewCheckout}).
 */
function carriedOrder(order: { session: string; prompt: string; }, target: { order?: { prompt: string; }; }) {
  return target.order === undefined ? order : { ...order, ...target.order };
}

/**
 * Has this STARTED agent reached the point where a prompt will be submitted, or why not (#3546, done-when 1)? `agent start` returning is
 * not it: a prompt sent before herdr reports `interactive_ready` can be typed and never submitted. Nothing is typed until it does.
 *
 * @returns why the order is held back, or `null` when the agent is ready
 */
function notReadyWhy(run: (args: string[]) => string, label: string, sleep: (ms: number) => void): string | null {
  const ready = pollAgent(run, label, { met: (f) => f.ready && f.status === "idle", boundMs: READY_BOUND_MS, sleep });
  return ready.met ? null : `"${label}" started but herdr never reported it interactive-ready within ${READY_BOUND_MS / 1000}s `
    + `(${ready.last}); nothing was typed`;
}

/**
 * Re-read `label` every {@link START_POLL_MS} until `met` holds of what herdr says, or `boundMs` has gone by. The bound is the SUM OF
 * THE WAITS, injected like {@link clearContext}'s settle, so a test does not pay it and a real call is bounded to a little over it.
 *
 *
 * @returns `last` is the final reading, or why there was none
 */
function pollAgent(run: (args: string[]) => string, label: string, { met, boundMs, sleep }: { met: (facts: { status: string; ready: boolean; }) => boolean; boundMs: number; sleep: (ms: number) => void; }): { met: true; } | { met: false; last: string; } {
  let last = "herdr never answered";
  for (let waited = 0; ; waited += START_POLL_MS) {
    try {
      const facts = readAgent(run, label);
      if (met(facts)) return { met: true };
      last = `${facts.status}, interactive_ready=${facts.ready}`;
    } catch (err) {
      last = `unreadable: ${herdrReason(err)}`;
    }
    if (waited >= boundMs) return { met: false, last };
    sleep(START_POLL_MS);
  }
}

/**
 * Read one agent: `{status, ready}`. THROWS when herdr cannot answer, and the caller says what that cost.
 */
export function readAgent(run: (args: string[]) => string, label: string): { status: string; ready: boolean; } {
  const agent = JSON.parse(run(["--session", "org", "agent", "get", herdrAgentName(label)]))?.result?.agent;
  if (agent === undefined) throw new Error("herdr's answer named no agent");
  return { status: String(agent.agent_status), ready: agent.interactive_ready === true };
}

/**
 * Did the agent TAKE the prompt just sent (#3546, done-when 2)? Waits {@link SUBMIT_BOUND_MS} for it to leave `idle`; if it has not, the text
 * is in the box unsubmitted (a newline landed where the submit should have), so the gate sends ONE Enter and waits {@link ENTER_BOUND_MS}.
 * The Enter is sent only on that evidence: an agent that went `working` is never sent one, or it would submit an empty line into its first turn.
 *
 * @returns why the order is UNDELIVERED, or `null` when the agent took it
 */
function untakenWhy(run: (args: string[]) => string, label: string, sleep: (ms: number) => void): string | null {
  const taken = (f: { status: string; }) => PROMPT_TAKEN.has(f.status);
  if (pollAgent(run, label, { met: taken, boundMs: SUBMIT_BOUND_MS, sleep }).met) return null;
  try {
    run(["--session", "org", "agent", "send-keys", herdrAgentName(label), "enter"]);
  } catch (err) {
    return `"${label}" stayed idle ${SUBMIT_BOUND_MS / 1000}s after its prompt and the Enter was refused (${herdrReason(err)})`;
  }
  const after = pollAgent(run, label, { met: taken, boundMs: ENTER_BOUND_MS, sleep });
  return after.met ? null : `"${label}" never started a turn: still ${after.last} ${ENTER_BOUND_MS / 1000}s after one Enter, `
    + `${SUBMIT_BOUND_MS / 1000}s after its prompt`;
}

/**
 * Undo a start whose first prompt did not land: close the workspace this tick opened, and release the row it claimed for the
 * role, so the gate offers the order again as an ORDER (the row reads unclaimed, a fresh process is started) and not as a second copy typed
 * on top of the text already in this one's box. The same two undos {@link spawnWorker} makes when the start itself fails.
 *
 *
 * @returns a clause to append to the refusal being reported
 */
function abandonedStart(target: { label: string; workspace?: string; claimed?: ClaimedRow; }, { run, claimer, env }: { run: (args: string[]) => string; claimer?: SpawnClaimer; env?: Record<string, string>; }): string {
  const closed = target.workspace === undefined ? "" : closedNote(run, target.workspace);
  const released = target.claimed !== undefined && claimer !== undefined
    ? claimer.release(target.claimed, target.label, env ?? spawnEnvironment()) : "";
  return `${closed}${released}`;
}

/**
 * IS THIS ORDER A FOLLOW-UP, whose session already holds the first-contact preamble (#2538)? Only a target that was neither
 * started this tick (`profile`) nor cleared before the order does. A resume is kept too, but a process this tick STARTED for one is
 * new and knows nothing, so it is briefed however it was ordered.
 *  @param context a {@link CONTEXT_ACTION} value
 */
function isFollowUp(target: { profile?: object; }, context: string) {
  return context !== CONTEXT_ACTION.CLEARED && target.profile === undefined;
}

/**
 * WHAT HAPPENS TO THE WINDOW BEFORE THIS ORDER (see {@link prepareContext}): `action` is a {@link CONTEXT_ACTION} value, `note` the
 * refusal of the context command when one was refused and the order still goes, and `undelivered` the refusal that stops it.
 * A process this tick STARTED has nothing to clear, so it is `cleared` without a command; a RESUME (#2470) is `kept` without one,
 * because its whole point is the context the session still has and a clear would wipe exactly what the interrupted turn had built.
 *
 * A REFUSED `/clear` OR `/compact` IS NOT A DELIVERY, AND IS NOT "DELIVERED ANYWAY" EITHER (#3546). The order goes after a refusal
 * that left the session reachable -- a window left big costs more than one cleared, which beats an order not sent -- but the word for
 * that was filed under `refused`, which the tick prints as UNDELIVERED, so one line said both. Now the order has ONE status: the
 * refusal rides on the DELIVERED line as `note`, and the prompt that follows is the real check, whose own refusal is UNDELIVERED. A refusal
 * that says the agent is gone (`agent_not_found`) is the one case where the order cannot land, and it stops here with herdr's words.
 *
 * @param ctx `contextRoot` is {@link instanceCacheRead}'s transcript root (#2688)
 */
function contextBefore(order: { causeKey: string; resume?: boolean; }, { run, sleep, contextRoot, clock, target, session }: {
        run: (args: string[]) => string; sleep?: (ms: number) => void; contextRoot?: string; clock?: OrderClock; session?: string;
        target: { label: string; profile?: object; };
    }): { action: string; note: string | null; } | { undelivered: string; } {
  if (order.resume === true) return { action: CONTEXT_ACTION.KEPT, note: null };
  if (target.profile) return { action: CONTEXT_ACTION.CLEARED, note: null };
  const { action, refusal, stateRefusal } = prepareContext(run, target.label, { sleep, contextRoot, clock, session });
  if (refusal === null) return { action, note: stateRefusal ?? null };
  return AGENT_ABSENT.test(refusal) ? { undelivered: refusal } : { action, note: refusal };
}

/**
 * #1311: THE OUTSIDE VERDICTS THIS TICK POSTS, or the one line that says they could not be read. The read is `registry`'s, so a throw from it is caught here too.
 */
function outsideVerdictLines(registry: ReviewerDeps["registry"], run: (args: string[]) => string): string[] {
  try {
    return postOutsideVerdictsOf(registry?.() ?? {}, run);
  } catch (err) {
    return [`outside verdicts not read this tick: ${firstLine(err)}`];
  }
}

/** A seat this tick woke is working NOW: it is set to `working` in `live`, or added to it when this tick started it. */
function markWorking(live: { label: string; status: string; }[], label: string) {
  const entry = live.find((a) => a.label === label);
  if (entry) entry.status = "working";
  else live.push({ label, status: "working" });
}

/**
 * #3568: A SEAT HERDR SAYS IS GONE IS LEFT OUT OF EVERY LATER ORDER OF THE TICK. `refusal` is herdr's own words, and only `agent_not_found` ({@link AGENT_ABSENT}) is
 * "gone": a busy or blocked seat still exists and keeps its place. One call that found the seat missing is the whole cost -- the tick of 2026-10-04T21:49Z asked herdr
 * about `worker-2702` seven times and every answer was the first one. A seat that DIES BETWEEN the roster read and the prompt still costs that one refusal, and says so.
 * @param live mutated: the seat leaves it @param gone mutated: the seat joins it
 */
function noteGoneSeat(live: { label: string; status: string; }[], gone: Map<string, string>, label: string, refusal: string) {
  if (!AGENT_ABSENT.test(refusal)) return;
  gone.set(label, firstLine(refusal));
  const at = live.findIndex((a) => a.label === label);
  if (at >= 0) live.splice(at, 1);
}

// --- #2405: A SPAWNED ENGINEER STARTS IN ITS ROW'S WORKTREE, BECAUSE THE SPAWNER CLAIMED THE ROW FIRST ---
//
// Measured by the chairman watching `worker-6` on 2026-09-24 and re-read at `a7a91408a`: the pane opened in the
// primary checkout, which `launchGate` refuses, and its order named `role-worker-6`, which did not exist (six of
// the eight engineer addresses have no such directory). The order also offered whichever linked worktree `git
// worktree list` named, which makes a spawned engineer BORROW one -- possibly `role-worker-5` while `worker-5` works in it, two agents' git
// commands in one tree. `ceo` accepted the pre-claim on the chairman's message: this section is the claim, run
// by the spawner as the address it is about to start, from a linked worktree that address owns.

