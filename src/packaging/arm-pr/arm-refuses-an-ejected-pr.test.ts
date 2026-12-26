// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every read and write goes through the fake code host; nothing here reaches GitHub, git, herdr or the fleet
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { runArmPr, EXIT } from "../../pulls/arm-pr-program.ts";
import { refusalBeforeArming } from "../../pulls/auto-arm-sweep-program.ts";
import { ejectionVerdict } from "../../pulls/pr-armed-state.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";
import type { EjectionCase } from "./arm-refuses-an-ejected-pr.types.ts";

const REPO = "a11ign/a11ign";
const LAST_REMOVAL = "2026-10-04T14:48:06Z";

afterEach(() => forgetActivation());

/** What #3460 looked like to the queue, and the one thing each control changes. */
const EJECTED_3460: EjectionCase = { ejectedAt: LAST_REMOVAL };

test("#3487 (1): #3460's ejection reads EJECTED, and the reason carries the ejection time and the remedy", () => {
  world3460(EJECTED_3460);
  const verdict = ejectionVerdict({ number: 3460, repo: REPO });
  assert.equal(verdict.kind, "ejected");
  assert.ok("why" in verdict && verdict.why.includes(LAST_REMOVAL), "the ejection time");
  assert.match("why" in verdict ? verdict.why : "", /without a push[^.]*fails the same way/);
  assert.match("why" in verdict ? verdict.why : "", /a push to the head/);
});

/** The code host reads a push since the last removal, no queue history and another reason for the removal all as "not ejected" (the plugin's `armed-state.test.ts` holds each of them). */
const PUSHED_SINCE = "(2)(3) not ejected: a push since, no history, another reason";

/** Each control is #3460 with ONE thing changed. */
const CONTROLS: Record<string, EjectionCase> = {
  [PUSHED_SINCE]: { ejectedAt: null },
  "it is IN the queue now, whatever the history says": { ...EJECTED_3460, queued: true },
};

test("#3487 (2)(3) CONTROLS: a push since, no queue history, another reason and a live queue entry are all CLEAR", () => {
  assert.ok(Object.keys(CONTROLS).length >= 2, "the controls exist, so the loop below cannot pass by being empty");
  for (const [name, scenario] of Object.entries(CONTROLS)) {
    world3460(scenario);
    assert.deepEqual(ejectionVerdict({ number: 3460, repo: REPO }), { kind: "clear" }, name);
  }
});

test("#3487 (4): a refused read is `cannot-ask` -- not clear, and not ejected -- for a throw and for an answer with no history", () => {
  for (const scenario of [{ ...EJECTED_3460, refuse: new Error("HTTP 502") }, { ...EJECTED_3460, unread: true }]) {
    assertCannotAsk(scenario);
  }
});

function assertCannotAsk(scenario: EjectionCase) {
  world3460(scenario);
  const verdict = ejectionVerdict({ number: 3460, repo: REPO });
  assert.equal(verdict.kind, "cannot-ask");
  assert.match("why" in verdict ? verdict.why : "", /#3460/);
}

function assertDoesNotArmAndCannotAsk(scenario: EjectionCase) {
  const out = driveArm(scenario);
  assert.equal(out.merged, false, out.said);
  assert.equal(out.code, EXIT.CANNOT_ASK);
}

function driveArm(scenario: EjectionCase) {
  const { pull } = world3460(scenario);
  const said: string[] = [];
  const code = runArmPr({ argv: ["--pr=3460", `--repo=${REPO}`], env: {}, sleep: () => "ok" as const,
    log: (line: string) => { said.push(line); }, error: (line: string) => { said.push(line); }, lanes: { lanes: [] } });
  return { code, said: said.join("\n"), merged: pull.armed };
}

/**
 * The fake code host with pull request #3460 (an org-less author, the row it closes unblocked) in the state `scenario` says.
 * @param scenario the EjectionCase that sets #3460's ejection time, queue entry and failures
 */
function world3460(scenario: EjectionCase) {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = REPO;
  world.rows.set(1, fakeRow(world, 1));
  const pull = fakePull(world, 3460, { body: "Closes #1", author: "worker-1", ejectedAt: scenario.ejectedAt ?? null, ejectionUnread: scenario.unread });
  if (scenario.queued === true) world.queue.entries = [{ state: "QUEUED", enqueuedAt: LAST_REMOVAL, position: 1, headSha: null, pull: 3460, pullId: "PR_3460" }];
  if (scenario.refuse !== undefined) world.failures.set("readQueueEjection", scenario.refuse);
  substituteCodeHost(host);
  return { world, pull };
}

test("#3487 (1) arm-pr: #3460's ejection is NOT armed -- no arm, exit DONE, the line carries the ejection time", () => {
  const out = driveArm(EJECTED_3460);
  assert.equal(out.merged, false, out.said);
  assert.equal(out.code, EXIT.DONE, "waiting for a push is not a failure, as a hold is not");
  assert.match(out.said, /NOT arming #3460/);
  assert.ok(out.said.includes(LAST_REMOVAL), out.said);
});

test("#3487 (2)(3) arm-pr CONTROLS: every changed fixture ARMS, so the refusal above was reached and decided", () => {
  for (const [name, c] of Object.entries(CONTROLS)) {
    assert.equal(driveArm(c).merged, true, name);
  }
});

test("#3487 (4) arm-pr: a refused read does not arm and exits CANNOT_ASK, the code an unreadable label list already gets", () => {
  for (const scenario of [{ ...EJECTED_3460, refuse: new Error("HTTP 502") }, { ...EJECTED_3460, unread: true }]) {
    assertDoesNotArmAndCannotAsk(scenario);
  }
});

test("#3487 sweep: `refusalBeforeArming` -- ejected is refused, a push since is clear, a refused read is `cannot-ask`", () => {
  const ask = (scenario: EjectionCase) => {
    const { world } = world3460(scenario);
    const verdict = refusalBeforeArming({ number: "3460", repo: REPO, author: "worker-1", prBody: "Closes: none — a fixture" });
    assert.ok(world.calls.every((call) => call === `readQueueEjection ${REPO}#3460`), `the only read for a non-lane author is the queue history: ${world.calls.join(" | ")}`);
    return verdict;
  };
  const ejected = ask(EJECTED_3460);
  assert.equal(ejected.kind, "ejected");
  assert.ok("why" in ejected && ejected.why.includes(LAST_REMOVAL));
  assert.equal(ask(CONTROLS[PUSHED_SINCE]).kind, "clear");
  assert.equal(ask({ ...EJECTED_3460, refuse: new Error("HTTP 502") }).kind, "cannot-ask");
});
