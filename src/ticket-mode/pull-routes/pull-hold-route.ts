/**
 * The owner's hold on purpose and release of a pull request (HEY-561): `POST /api/pulls/hold` and `POST /api/pulls/release`, which `hold_pr` and `release_pr` send.
 *
 * A HOLD makes the pull request a draft, records the hold in `merge-holds.json` and in its run's `held-pulls.jsonl`, puts `hold:board` on and records why in the ticket's Decisions. Unlike `disarm`'s, it also keeps a reviewer from starting.
 *
 * A RELEASE, in order, each step stopping the rest when it fails and the answer naming what was done: the decision recorded, the pull request marked ready, the hold ended and the label lifted (unless something else wants it), the run's file told,
 * a comment posted, the arm bot asked when the head is approved, and the review started. Calling it again finishes what was left. It ends the hold after removals from the merge queue too (HEY-693), which needs `why`. THE BOARD NEVER ARMS (A11-506). A draft a person made by hand on GitHub is theirs to undo (HEY-305).
 *
 * BOTH LIVE UNDER `/api/pulls/`, AND THE TICKET HOOK REFUSES THEM TO EVERY RUN (`BOARD_PULL_ROUTE_REFUSAL`).
 */

import { commonRefusal } from "../board-routes/tracker-write-route/request-checks.ts";
import { holdReasonRefusal } from "../pull-opening/held-pulls.ts";
import type { Answer } from "./index.types.ts";
import type { HoldRoute, PullHoldDependencies, PullHoldRequest } from "./pull-hold-route.types.ts";
import { hold } from "./pull-hold-route/hold.ts";
import { targetOf } from "./pull-hold-route/hold-target.ts";
import { refuse } from "./pull-hold-route/refusals.ts";
import { release } from "./pull-hold-route/release.ts";

const ROUTES: Readonly<Record<string, HoldRoute>> = {
  "/api/pulls/hold": { doing: "holding a pull request", reasonRefusal: holdReasonRefusal, carryOut: hold },
  "/api/pulls/release": { doing: "releasing a held pull request", reasonRefusal: releaseReasonRefusal, carryOut: release },
};

/**
 * The hold and release routes over `dependencies`, for `request`; undefined for any other request. A malformed request, a missing `confirm: true` or a code host without the operations is a 400, a board with no state directory or queue a 501, a pull
 * request that cannot be read a 503, one of no ticket, not open or made a draft by a person a 409, and a host that does not do as asked a 502.
 */
export async function pullHoldRoute(dependencies: PullHoldDependencies, request: PullHoldRequest): Promise<Answer | undefined> {
  const route = ROUTES[request.path];
  if (route === undefined || request.method !== "POST") return undefined;
  const refusal = commonRefusal(request.body, route.doing) ?? route.reasonRefusal(request.body.why);
  if (refusal !== null) return refuse(400, refusal);
  const target = await targetOf(dependencies, request.body);
  return Array.isArray(target) ? target : route.carryOut(target);
}

/** Why the `why` of a release, which it may leave out, is refused. PURE. */
function releaseReasonRefusal(why: unknown): string | null {
  if (why === undefined) return null;
  return typeof why === "string" && why.trim() !== "" ? null : "why must be a non-empty string";
}
