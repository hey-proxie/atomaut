// @ts-check
// module: the atomic reviewer's port -- starts the gate's codex reviewer on a ready pull request, once per head, behind the reviewer contract (A11-161)
//
// EVERY CALL THAT SPAWNS A PROGRAM ANSWERS A PROMISE (A11-379, reviewer contract 2.0). A start held the board's loop about nine times, about 10 s, because its herdr, git, install, token mint and claim calls were synchronous spawns on the board's thread. They run
// through the async runners now (`board.runAsync`, the gate's `*Async` steps, the code host's claim calls), and the port stays in the board's process, so what it keeps (the heads it started, the instances it saw, the trust answers) is kept. A start in flight
// holds its seat: a second start of it is refused, and a close or retire of it waits, since the loop runs between the steps of a start.
// MOVED OUT OF `ticket-mode/reviewer-port.ts`, with nothing changed in what it does. THE PORT IS THE POOL'S ONLY SEAM: `start` a reviewer for one pull request at one head, and `live`, whether
// one is running for that head. It also `close`s a reviewer once its verdict is posted, `retire`s a pull request's reviewer and checkout once the pull request has merged or closed, and lists
// (`listedPulls`) the reviewer workspaces the session holds, for one a `ticket:review` start left that the pool does not remember. The adapter starts the gate's own reviewer, `spawnReviewer` in
// `wake.ts`, with its trust rules (`review-trust.ts`) and its verdict door, in the tickets' herdr session. Nothing here copies that code: THE GATE STAYS CORE'S, shared with the org's own
// reviewer, and reaches this plugin through `deps.reviewing` (a plugin imports core's types only, ADR 0001). The reviewer posts as the reviewer App the host declares (`a11ign-reviewer` when it declares none).
import type { ReviewerPort } from "../../src/plugins/contracts/reviewer.ts";
import type { ReviewerHelpers } from "../../src/plugins/manifest.ts";
import { boardOf } from "./port-m1.ts";
import type { Context, ReviewerSettings, Seams } from "./port-m1.ts";
import { checkoutPathOf, closeReviewer, listedPullUrls, liveReviewer, nudgeReviewer, progressOfReviewer, repostReviewerVerdict, repromptReviewer, retireReviewer, seatOf, settledReviewer, startReviewerOnce, unblockReviewer, verdictFileIn } from "./port-m2.ts";
export { CONTINUE_WORDS, REVIEWER_ENDED_CONFIRM_MS, clonedSeatOf, verdictFileIn } from "./port-m2.ts";
export { REVIEW_CAUSE, portWhereGateLoads } from "./port-m1.ts";
export type { ReviewerSettings, Seams } from "./port-m1.ts";

/**
 * The atomic adapter: the gate's codex reviewer, started in the tickets' herdr session. The gate's functions name the org's session, so the calls they make are retargeted to the board's session
 * here, and nothing else about them changes. It refuses a pull request whose author is not the org's own (`review-trust.ts`): the gate's verdict door and pane reader run only in the org's
 * session, so an outside reviewer has no place to post from. The head each reviewer was started for is in the board's `heads` (by seat label), which the pool keeps across a restart, so a restart
 * starts a reviewer again only for a head it has not reviewed. It refuses a head whose checks have not settled green: the gate's verdict is asked only of settled checks.
 * `settings` is what the host file sets for it.
 */
export function atomicReviewerPort(helpers: ReviewerHelpers, seams: Seams = {}, settings: ReviewerSettings = {}): ReviewerPort {
  const context: Context = { helpers, seams, settings, trustAnswers: new Map(), holding: new Map(), checkouts: new Map(), idleSince: new Map() };
  return {
    live: (ref) => liveReviewer(context, ref),
    start: (ref, brief, how) => startReviewerOnce(context, ref, brief, how),
    progress: (ref) => progressOfReviewer(context, ref),
    nudge: (ref) => nudgeReviewer(context, ref),
    settled: (ref) => settledReviewer(context, ref),
    verdictFileOf: ({ pr, head }) => {
      const seat = seatOf(context, pr);
      return "refusal" in seat ? null : verdictFileIn(checkoutPathOf(context, seat.label), seat.number, head, boardOf(context).verdict);
    },
    repostVerdict: (ref, file) => repostReviewerVerdict(context, ref, file),
    reprompt: (ref, brief) => repromptReviewer(context, ref, brief),
    unblock: (ref) => unblockReviewer(context, ref),
    close: (ref) => closeReviewer(context, ref),
    retire: (pr, how) => retireReviewer(context, pr, how),
    listedPulls: () => listedPullUrls(context),
  };
}

