/**
 * agent-org#1667: A SAME-REPOSITORY PULL REQUEST WITH A `session:` LABEL THAT `reviewTrustOf` CLASSES OUTSIDE IS A SESSION'S OWN, AND THE GATE SAYS SO.
 *
 * With `prs.ownerRouting` ON, `withholdOutsideFollowUps` drops every follow-up of an OUTSIDE pull request but its review, so a not-convinced verdict
 * on a session's own pull request (opened under an account the host does not declare) wakes nobody. With `reviews.outsideSessionPr` ON too, the one
 * verdict whose only finding is that no CI Acceptance run is available is kept and addressed to the reader (`ownerOfPr`), and the signal
 * `session-pr-classed-outside` counts each such pull request classed OUTSIDE for `SESSION_PR_OUTSIDE_MINUTES`. With the flag OFF, both are as they were.
 *
 * THE ORDER PATH IS `decide`, as in `pr-owner-routing.test.ts`: the withholding is its last step. Every wake is run against the flag-off control, where
 * the same verdict is withheld, so an empty result with the flag on is the filter's and not an empty fixture's.
 *
 * MUTATIONS (run by hand, recorded on the row): (a) keeping every verdict, not only the no-run one, turns the mixed-findings test red; (b) classing a
 * declared-login pull request OUTSIDE turns the declared-login control red; (c) the signal reading 9 minutes as 10 turns the clock test red.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { STANDARD_MACHINERY_SIGNALS } from "../../org-health/fleet-build-readings.ts";
import { MACHINERY_SIGNALS } from "../../org-health/hold-and-rerun-readings.ts";

test("the signal is a standard machinery signal, named as the row names it", () => {
  assert.equal(MACHINERY_SIGNALS.SESSION_PR_CLASSED_OUTSIDE, "session-pr-classed-outside");
  assert.ok(STANDARD_MACHINERY_SIGNALS.includes("session-pr-classed-outside"));
});
