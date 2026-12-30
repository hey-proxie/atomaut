// @ts-check
/**
 * module: the atomic reviewer's port -- starts the gate's codex reviewer on a ready pull request, once per head, behind the reviewer contract (A11-161)
 *
 * EVERY CALL THAT SPAWNS A PROGRAM ANSWERS A PROMISE (A11-379, reviewer contract 2.0). A start held the board's loop about nine times, about 10 s, because its herdr, git, install, token mint and claim calls were synchronous spawns on the board's thread. They run
 * through the async runners now (`board.runAsync`, the gate's `*Async` steps, the code host's claim calls), and the port stays in the board's process, so what it keeps (the heads it started, the instances it saw, the trust answers) is kept. A start in flight
 * holds its seat: a second start of it is refused, and a close or retire of it waits, since the loop runs between the steps of a start.
 * MOVED OUT OF `ticket-mode/reviewer-port/reviewer-port.ts`, with nothing changed in what it does. THE PORT IS THE POOL'S ONLY SEAM: `start` a reviewer for one pull request at one head, and `live`, whether
 * one is running for that head. It also `close`s a reviewer once its verdict is posted, `retire`s a pull request's reviewer and checkout once the pull request has merged or closed, and lists
 * (`listedPulls`) the reviewer workspaces the session holds, for one a `ticket:review` start left that the pool does not remember. The adapter starts the gate's own reviewer, `spawnReviewerAsync` in
 * the gate, with its trust rules (`review-trust.ts`) and its verdict door, in the tickets' herdr session. Nothing here copies that code: THE GATE STAYS CORE'S, shared with the org's own
 * reviewer, and reaches this plugin through `deps.reviewing` (a plugin imports core's types only, ADR 0001). The reviewer posts as the reviewer App the host declares (`a11ign-reviewer` when it declares none).
 */
import type { CloseAnswer, PromptAnswer, RetireAnswer, RetireHow, ReviewerPort, ReviewerRef } from "../../src/plugins/contracts/reviewer.types.ts";
import type { ReviewerHelpers } from "../../src/plugins/manifest/reviewer.types.ts";
import { blockedFileIn } from "./blocked-file.ts";
import type { GateRefusal, HoldingSeatOptions, LoadGate, StartOnceOptions } from "./port.types.ts";
import { readyAt } from "./port/checkout-ready.ts";
import { boardOf, checkoutPathOf } from "./port/port-context.ts";
import type { Context, QueuedWork, ReviewerSettings, Seams } from "./port/port-context.types.ts";
import { repromptReviewer, startReviewer } from "./port/review-start.ts";
import { forgetIdle, isLiveReviewer, progressOfReviewer, settledReviewer } from "./port/reviewer-status.ts";
import { continueHeld, unblockReviewer } from "./port/reviewer-unstick.ts";
import { closeHeld, retireHeld } from "./port/seat-teardown.ts";
import { listedPullUrls, seatOf } from "./port/seats.ts";
import { verdictFileIn } from "./port/verdict-files.ts";
import { repostReviewerVerdict } from "./port/verdict-posting.ts";
import { verdictReader } from "./port/verdict-reader.ts";
export { REVIEW_CAUSE } from "./port/review-start.ts";
export { REVIEWER_ENDED_CONFIRM_MS } from "./port/reviewer-status.ts";
export { CONTINUE_WORDS } from "./port/reviewer-unstick.ts";
export { clonedSeatOf } from "./port/seats.ts";
export { verdictFileIn } from "./port/verdict-files.ts";
export { verdictReader } from "./port/verdict-reader.ts";


/**
 * The atomic adapter: the gate's codex reviewer, started in the tickets' herdr session. The gate's functions name the org's session, so the calls they make are retargeted to the board's session
 * here, and nothing else about them changes. It refuses a pull request whose author is not the org's own (`review-trust.ts`): the gate's verdict door and pane reader run only in the org's
 * session, so an outside reviewer has no place to post from. The head each reviewer was started for is in the board's `heads` (by seat label), which the pool keeps across a restart, so a restart
 * starts a reviewer again only for a head it has not reviewed. It refuses a head whose checks have not settled green: the gate's verdict is asked only of settled checks.
 * `settings` is what the host file sets for it. `helpers` is what the port reads of the board and the gate, and `seams` what it runs through (`{}` for the gate's own).
 */
export function atomicReviewerPort(helpers: ReviewerHelpers, seams: Seams, settings: ReviewerSettings = {}): Required<ReviewerPort> {
  const context: Context = { helpers, seams, settings, trustAnswers: new Map(), holding: new Map(), checkouts: new Map(), idleSince: new Map(), frozenRows: new Map(), verdicts: verdictReader(seams.openFile) };
  return { ...reviewerReadsOf(context), ...reviewerCallsOf(context) };
}

function reviewerReadsOf(context: Context): Required<Pick<ReviewerPort, "live" | "progress" | "settled" | "verdictFileOf" | "blockedOf" | "listedPulls" | "seatLabelOf">> {
  return {
    seatLabelOf: (pr) => seatLabelOfPull(context, pr),
    live: (ref) => isLiveReviewer(context, ref),
    progress: (ref) => progressOfReviewer(context, ref),
    settled: (ref) => settledReviewer(context, ref),
    verdictFileOf: (ref) => verdictFileOfReviewer(context, ref),
    blockedOf: (ref) => blockedFileOfReviewer(context, ref),
    listedPulls: () => listedPullUrls(context),
  };
}

function reviewerCallsOf(context: Context): Required<Pick<ReviewerPort, "start" | "nudge" | "repostVerdict" | "reprompt" | "unblock" | "close" | "retire">> {
  return {
    start: (ref, brief, how) => startReviewerOnce({ context, ref, brief, how }),
    nudge: (ref) => nudgeReviewer(context, ref),
    repostVerdict: (ref, file) => repostReviewerVerdict(context, ref, file),
    reprompt: (ref, brief) => repromptReviewer(context, ref, brief),
    unblock: (ref) => unblockReviewer(context, ref),
    close: (ref) => closeReviewer(context, ref),
    retire: (pr, how) => retireReviewer(context, pr, how),
  };
}

function seatLabelOfPull(context: Context, pr: string): string | null {
  const seat = seatOf(context, pr);
  return "refusal" in seat ? null : seat.label;
}

/**
 * The verdict file of the reviewer of the pull request `pr` at `head`, as `context` reads it. Looks at one checkout run one after another: a look never shares the answer of one that began before the file was written (HEY-535).
 */
function verdictFileOfReviewer(context: Context, { pr, head }: ReviewerRef): Promise<string | null> | null {
  const seat = seatOf(context, pr);
  if ("refusal" in seat) return null;
  const tree = checkoutPathOf(context, seat.label);
  const wanted = { number: seat.number, head, verdict: boardOf(context).verdict };
  const { ready } = context.seams;
  return context.verdicts.inTurn(tree, async () => verdictFileIn(tree, wanted, { reader: context.verdicts, since: ready === undefined ? null : await readyAt(ready, seat.label) }));
}

function blockedFileOfReviewer(context: Context, { pr, head }: ReviewerRef) {
  const seat = seatOf(context, pr);
  return "refusal" in seat ? null : blockedFileIn(checkoutPathOf(context, seat.label), head);
}

/**
 * A START IN FLIGHT HOLDS ITS SEAT (A11-379). The loop runs between the steps of a start, so two sweeps, or a sweep and `ticket:review`, could start the same seat at once: a second start of a seat whose start has not settled is refused, which the pool
 * reads as "try on a later sweep". The seat leaves the set when its start ends, whatever it came to. A start that went ahead is a new turn, so the seat's idle time is forgotten (A11-519): what was read of its last reviewer
 * says nothing of this one. A refused start began none, and the old reviewer's time stands. `context` is the port's, `ref` the pull request and head, `brief` what the reviewer is told, and `how` which model it starts on.
 */
async function startReviewerOnce({ context, ref, brief, how }: StartOnceOptions): ReturnType<ReviewerPort["start"]> {
  const seat = seatOf(context, ref.pr);
  if ("refusal" in seat) return seat;
  const doing = context.holding.get(seat.label);
  if (doing !== undefined) return { refusal: `no reviewer for ${ref.pr}: a reviewer for it is still ${doing}` };
  const started = await holdingSeat({ context, label: seat.label, doing: "starting", work: () => startReviewer(context, ref, { brief, seat, model: how?.fallback === true ? context.settings.fallbackModel : undefined, claimWaits: how?.claimWaits }) });
  if (!("refusal" in started)) forgetIdle(context, seat.label);
  return started;
}

/**
 * Runs `work` with the seat held for `doing`, and lets it go however `work` ends. The loop runs between the steps of a start, a close or a retire, so a second call for the seat could begin in the middle of the first: callers ask
 * `holding` before they hold (A11-379). `context` is the port's and `label` the seat's.
 */
async function holdingSeat<T>({ context, label, doing, work }: HoldingSeatOptions<T>): Promise<T> {
  context.holding.set(label, doing);
  return runReleasingSeat(context, label, work);
}

/** Runs `work`, then lets the seat `label` go from `context`'s `holding`, whether `work` returned or threw. */
async function runReleasingSeat<T>(context: Context, label: string, work: QueuedWork<T>): Promise<T> {
  try {
    return await work();
  } finally {
    context.holding.delete(label);
  }
}

/**
 * Closes the seat's reviewer for `pr` at `head`. A start, a close or a retire in flight is asked again: its checkout and its workspace are still being made, or closed. `context` is the port's.
 */
async function closeReviewer(context: Context, { pr, head }: ReviewerRef): Promise<CloseAnswer> {
  const seat = seatOf(context, pr);
  if ("refusal" in seat) return seat;
  if (context.holding.has(seat.label)) return { state: "busy" };
  return holdingSeat({ context, label: seat.label, doing: "closing", work: () => closeHeld(context, seat, { pr, head }) });
}

async function nudgeReviewer(context: Context, { pr, head }: ReviewerRef): Promise<PromptAnswer> {
  const seat = seatOf(context, pr);
  if ("refusal" in seat) return seat;
  if (boardOf(context).heads.get(seat.label) !== head) return { refusal: `no continue for ${pr}: ${seat.label} was not started for ${head}` };
  const doing = context.holding.get(seat.label);
  if (doing !== undefined) return { refusal: `no continue for ${pr}: a reviewer for it is still ${doing}` };
  return holdingSeat({ context, label: seat.label, doing: "continuing", work: () => continueHeld(context, seat, pr) });
}

async function retireReviewer(context: Context, pr: string, how?: RetireHow): Promise<RetireAnswer> {
  const seat = seatOf(context, pr);
  if ("refusal" in seat) return seat;
  const doing = context.holding.get(seat.label);
  if (doing !== undefined) return { refusal: `no retire for ${pr}: a reviewer for it is still ${doing}, and is retired once it is not` };
  forgetIdle(context, seat.label);
  return holdingSeat({ context, label: seat.label, doing: "retiring", work: () => retireHeld(context, seat, { pr, stalled: how?.stalled === true }) });
}

/**
 * The port for a host where the gate does not load (a host with no `primary`): it starts nothing and holds nothing, answering as an empty session would, so a caller that asks before it reads
 * `refusal()` gets an answer and not the gate's own exception. `refusal` is asked at each call, so a gate that loads later is the port again. `port` is the port the gate's calls are made through.
 */
export function portWhereGateLoads(port: Required<ReviewerPort>, refusal: GateRefusal): Required<ReviewerPort> {
  const refused = (pr: string): string => `no reviewer for ${pr}: the reviewer's gate does not load on this host: ${refusal()}`;
  const doesLoad = (): boolean => refusal() === null;
  const gate: LoadGate = { loads: doesLoad, refused };
  return { ...gatedReadsOf(port, gate), ...gatedCallsOf(port, gate) };
}

function gatedReadsOf(port: Required<ReviewerPort>, { loads }: LoadGate): Required<Pick<ReviewerPort, "live" | "progress" | "settled" | "verdictFileOf" | "blockedOf" | "listedPulls" | "seatLabelOf">> {
  return {
    seatLabelOf: (pr) => (loads() ? port.seatLabelOf(pr) : null),
    progress: async (ref) => (loads() ? port.progress(ref) : null),
    live: async (ref) => loads() && port.live(ref),
    listedPulls: async () => (loads() ? port.listedPulls() : []),
    settled: async (ref) => (loads() ? port.settled(ref) : "gone"),
    verdictFileOf: (ref) => (loads() ? port.verdictFileOf(ref) : null),
    blockedOf: (ref) => (loads() ? port.blockedOf(ref) : null),
  };
}

function gatedCallsOf(port: Required<ReviewerPort>, { loads, refused }: LoadGate): Required<Pick<ReviewerPort, "start" | "nudge" | "repostVerdict" | "reprompt" | "unblock" | "close" | "retire">> {
  return {
    start: async (ref, brief, how) => (loads() ? port.start(ref, brief, how) : { refusal: refused(ref.pr) }),
    nudge: async (ref) => (loads() ? port.nudge(ref) : { refusal: refused(ref.pr) }),
    close: async (ref) => (loads() ? port.close(ref) : { refusal: refused(ref.pr) }),
    retire: async (pr, how) => (loads() ? port.retire(pr, how) : { refusal: refused(pr) }),
    repostVerdict: async (ref, file) => (loads() ? port.repostVerdict(ref, file) : { refusal: refused(ref.pr), final: true }),
    reprompt: async (ref, brief) => (loads() ? port.reprompt(ref, brief) : { refusal: refused(ref.pr) }),
    unblock: async (ref) => (loads() ? port.unblock(ref) : null),
  };
}
