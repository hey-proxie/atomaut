// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, the tracker, the code host and the clock are injected
/** module: HEY-248 -- a decision alone does not re-plan a run that has merged a plan step: it starts its next step on the plan it has, unless the decision starts with `Re-plan` */
import { test } from "node:test";
import { createFakeTracker, fakeTicket } from "../../../plugins/fakes/tracker.ts";
import { poolFixture } from "../pool-fixture.ts";
import { PLANNER } from "../standoff/pool-standoff-fixture.ts";
import { stampedPlan } from "../../plan-claims/plan-stamp.ts";
import { descriptionHash } from "../../ticket-source/ticket-read.ts";
import { isAskingForReplan } from "../../decisions/decisions-change.ts";
import type { PlanStep } from "./pool-decision-keeps-plan.types.ts";
import assert from "node:assert/strict";

const KEY = "NBF-1";
const BODY = "Fit the view.\n\n## Done-when\n\n- it fits";
const PLAN_FILE = `${KEY}-0001-plan-fit.md`;
const withDecision = (description: string, line: string): string => `${description}\n\n## Decisions (Daniel, 2026-12-21)\n\n* **Decision:** ${line}\n`;
const MERGED = [{ step: 1, of: 3, prs: ["https://github.com/o/r/pull/1"] }];

/** A queued run whose plan was stamped with `BODY`, over a tracker that now holds `now`; `steps` are the plan steps it has merged. Nothing is started. */
async function queuedRun(now: string, steps: readonly PlanStep[]) {
  const source = createFakeTracker([fakeTicket(KEY, { description: BODY })]);
  const stamp = { updatedAt: null, hash: descriptionHash(BODY), files: [PLAN_FILE], description: BODY };
  source.attach(KEY, PLAN_FILE, stampedPlan("# Fit\n\n## Approach\n\nFit it.\n\n## Paths\n\n- `nbl-ui-netbox:src/a.ts`\n", stamp));
  const made = poolFixture({ keys: [KEY], source, tickets: PLANNER, descriptions: { [KEY]: BODY } });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => ({ ...entry, plannedAgainst: { ...stamp, named: [] }, ...(steps.length === 0 ? {} : { steps, planSteps: 3 }) })) });
  await source.updateTicketText!(KEY, { description: now });
  return { ...made, source };
}

test("HEY-248: a run with a merged step whose ticket gains only a decision keeps its plan: no stale mark, and its next step starts on it", async () => {
  const run = await queuedRun(withDecision(BODY, "the wait is over, go on with step 3"), MERGED);
  await run.pool.refreshTracker();
  assert.equal(run.entry(KEY).ticketChange, undefined, "the card shows no stale mark");
  await run.pool.tick();
  assert.equal(run.entry(KEY).plan, undefined, "it is not planned again");
  assert.deepEqual(run.entry(KEY).steps, MERGED, "its merged steps are kept");
});

test("HEY-248: the same run is planned again when the decision starts with Re-plan, and the stale mark says so", async () => {
  const run = await queuedRun(withDecision(BODY, "Re-plan: drop step 3"), MERGED);
  await run.pool.refreshTracker();
  assert.notEqual(run.entry(KEY).ticketChange, undefined, "the card shows the stale mark");
  await run.pool.tick();
  assert.notEqual(run.entry(KEY).plan, undefined, "it is a planning run again");
});

test("HEY-248: the same run is planned again when text outside the Decisions changes, a decision with it or not", async () => {
  const run = await queuedRun(withDecision(`${BODY}\n- and it replays`, "go on with step 3"), MERGED);
  await run.pool.refreshTracker();
  assert.notEqual(run.entry(KEY).ticketChange, undefined);
  await run.pool.tick();
  assert.notEqual(run.entry(KEY).plan, undefined);
});

test("HEY-248: a run with no merged step is planned again on a new decision, as today", async () => {
  const run = await queuedRun(withDecision(BODY, "the wait is over"), []);
  await run.pool.refreshTracker();
  assert.notEqual(run.entry(KEY).ticketChange, undefined, "no merged step: the stale mark stands");
  await run.pool.tick();
  assert.notEqual(run.entry(KEY).plan, undefined);
});

test("HEY-297: a run with no merged step keeps its plan when the only new decision records why it was started anyway", async () => {
  const run = await queuedRun(withDecision(BODY, "Start anyway: the host is idle (it overlapped NBF-2 on src/a.ts)"), []);
  await run.pool.refreshTracker();
  assert.equal(run.entry(KEY).ticketChange, undefined, "no stale mark");
  await run.pool.tick();
  assert.equal(run.entry(KEY).plan, undefined, "it is not planned again");
});

test("HEY-297: a second decision beside it plans the run again", async () => {
  const run = await queuedRun(`${withDecision(BODY, "Start anyway: idle")}* **Decision:** ship it behind a flag\n`, []);
  await run.pool.refreshTracker();
  await run.pool.tick();
  assert.notEqual(run.entry(KEY).plan, undefined);
});

test("HEY-365: a run with no merged step keeps its plan when the only new decision records a link", async () => {
  const run = await queuedRun(withDecision(BODY, "Linked: NBF-1 blocks NBF-2: NBF-2 needs the route"), []);
  await run.pool.refreshTracker();
  assert.equal(run.entry(KEY).ticketChange, undefined, "no stale mark");
  await run.pool.tick();
  assert.equal(run.entry(KEY).plan, undefined, "it is not planned again");
});

test("HEY-248: a decision asks for a re-plan only when its own words start with Re-plan, after its list mark and label", () => {
  assert.equal(isAskingForReplan(["* **Decision:** Re-plan: drop step 3"]), true);
  assert.equal(isAskingForReplan(["- replan, the premise is false"]), true);
  assert.equal(isAskingForReplan(["REPLAN"]), true);
  assert.equal(isAskingForReplan(["- **Re-plan:** drop step 3"]), true);
  assert.equal(isAskingForReplan(["1. Re-plan drop step 3"]), true);
  assert.equal(isAskingForReplan(["* **Decision:** the wait is over; do not re-plan step 3"]), false);
  assert.equal(isAskingForReplan(["* **Decision:** replanning is not needed"]), false);
  assert.equal(isAskingForReplan([]), false);
});
