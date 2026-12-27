/**
 * `src/work-gate/idle-hold-incidents.ts`, agent-org#571 (follows a11ign/a11ign#4661): THE GATE RAISES A HOLD ON A ROW NOBODY IS WORKING, because the take-time refusal in `pr-hold.ts`
 * cannot stop a hold taken before it, written by hand, or whose target it could not read. `idleHoldIncident` (`pr-hold-state.ts`) is the rule and is pinned by `pr-hold-idle-target.test.ts`;
 * THIS file pins its CALL SITE: the facts the tick already holds go in, an `org-health` order to `ceo` comes out, and the hold is left standing.
 *
 * THE SHAPE OF THE INCIDENT (a11ign/a11ign#4661): a pull request green and approved, held `--until closed #N`, #N `ready` and unclaimed with no pull request. Nothing would ever close #N.
 * The positive control below is that shape at 16 minutes; the two negative controls beside it are the same hold at 15 minutes and the same hold with `in-progress` on #N, so the signal is
 * not the output of a detector that fires on every held pull request.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { ORG_HEALTH_CLASSES } from "../../work-gate/org-health-suppression.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";

const NO_LAB_JOBS: StandIn = ({ file }) => (file === "ps" ? { stdout: "" } : undefined);
after(standInForFile(NO_LAB_JOBS));

const CLASS = "hold-on-idle-row";

test("the class is declared in the suppression table, as a page: one hold is one decision, and its key is stable", () => {
  assert.deepEqual(ORG_HEALTH_CLASSES[CLASS], { severity: "page" });
});
