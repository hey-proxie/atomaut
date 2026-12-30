/**
 * Every fact read here (herdr, GitHub, the cycle ledger) is injected, so the row's Acceptance command runs without a token.
 * It is its own file because `wake.test.ts` spawns `route`, which reaches `gh`, and the token-less acceptance job refused it.
 */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";
import { REPO } from "../../project/project-identity.ts";
import { labelArmedPr, unknownSessionLabels } from "../../pulls/arm-pr-program.ts";
import { labelAfterCreate } from "../../pulls/pr-open.ts";
import { claimRow } from "../../row-claim/claim-writes/label-claim.ts";
import { laneReason, runnerReason } from "../../row-claim/eligibility/runner-rule.ts";
import { CLAIM_LABEL, STARTED_LABEL } from "../../row-claim/row-claim-program.ts";
import type { HostMember, Restore, RowsRequest } from "./wake-spare-family.test.types.ts";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

/** Names INSIDE the family, the largest of them spelled every way a reader could mishandle. */
const IN_FAMILY = ["worker-4", "worker-9", "worker-10", "worker-11", "worker-99", "worker-1000"];
/**
 * Names OUTSIDE it: below `from`, a second spelling, another prefix, and not a number. An assertion that a name is accepted proves nothing beside a reader that accepts everything, so every reader is also asked for these.
 */
const OUTSIDE = ["worker-3", "worker-0", "worker-09", "worker-04", "worker-", "worker-9x", "worker-4.5",
  "worker--5", "worker-capture-9", "workers-9", "worker-fleet", "worker-<n>", "Worker-9"];

const armed = (label: string) => {
  const pull = armRowFor(label);
  const errors: string[] = [];
  const restore = captureConsoleErrors(errors);
  try {
    const { refused } = labelArmedPr({ number: "9001", repo: "org/repo", prBody: "Closes #2403\n" });
    return { refused, edited: pull.labels.includes(label), errors };
  } finally {
    restore();
    forgetActivation();
  }
};

function armRowFor(label: string) {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = "org/repo";
  world.rows.set(2403, fakeRow(world, 2403, { labels: [label] }));
  const pull = fakePull(world, 9001);
  substituteCodeHost(host);
  return pull;
}

function captureConsoleErrors(errors: string[]): Restore {
  const original = console.error;
  console.error = (line: string) => { errors.push(line); };
  return () => { console.error = original; };
}

function assertArmingRefused(got: ReturnType<typeof armed>, name: string): void {
  assert.deepEqual([got.refused, got.edited], [true, false], `${name} is refused and nothing is applied`);
  assert.match(got.errors.join("\n"), /every worker-<n> for n from 4/, "and the refusal names the family it would have accepted");
}

test("#2403 ACCEPTANCE (2), reader 1 -- arm-pr's live check: `session:worker-<n>` arms the PR, `session:worker-3` does not", () => {
  for (const name of ["worker-4", "worker-9", "worker-11"]) {
    const got = armed(`session:${name}`);
    assert.deepEqual([got.refused, got.edited], [false, true], `${name} labels the PR`);
  }
  for (const name of ["worker-3", "worker-09"]) assertArmingRefused(armed(`session:${name}`), name);
});

test("#2403 ACCEPTANCE (2), reader 2 -- the unknown-label check", () => {
  assert.deepEqual(unknownSessionLabels(IN_FAMILY.map((n) => `session:${n}`)), []);
  assert.deepEqual(unknownSessionLabels(OUTSIDE.map((n) => `session:${n}`)).map((u) => u.label),
    OUTSIDE.map((n) => `session:${n}`), "every outside name is reported, not dropped");
  assert.ok(unknownSessionLabels(["session:worker-3"]).every((u) => u.retired === false),
    "and an unknown name is not told it was retired by the Org Reset");
});

test("#2403 ACCEPTANCE (2), reader 3 -- laneReason: a lane naming a family member reserves the row; one naming a non-member reserves nothing", () => {
  const reason = laneReason(["ready", "lane:worker-9"], "worker-5");
  assert.ok(reason?.includes("worker-9's lane"), "worker-9 is a live owner, so the row is its lane's");
  assert.equal(laneReason(["ready", "lane:worker-9"], "worker-9"), null, "and the owner itself proceeds");
  for (const name of OUTSIDE) {
    assert.equal(laneReason(["ready", `lane:${name}`], "worker-5"), null,
      `${name} names no session, so a lane for it reserves nothing (a reservation nobody can claim is a stuck row)`);
  }
});

test("#2403 ACCEPTANCE (2), reader 4 -- runnerReason compares the label to the asking session and reads no roster", () => {
  for (const runner of ["worker-9", "worker-31", "worker-tooling"]) {
    assert.equal(runnerReason(["ready", `runner:${runner}`], runner), null, `${runner} may take its own row`);
    assert.match(String(runnerReason(["ready", `runner:${runner}`], "worker-5")), /reserved for/,
      `${runner}'s row is refused to another session`);
  }
  assert.match(String(runnerReason(["ready", "runner:worker-3"], "worker-9")), /reserved for worker-3/,
    "a name outside the family is still just a string: nobody but that name takes it");
});

test("#2403: pr-open labels a PR opened from a family member's tree, and not one from a non-member's", () => {
  const arguments_ = ["--head", "agent/x-2403"];
  assert.deepEqual(labelAfterCreate("create", arguments_, { owner: "worker-9", branch: null }),
    [["fake-label", "session:worker-9", "", "--head", "agent/x-2403"]], "the label step the code host builds for `session:<name>` (its real argument list is plugins/github/rows/pulls/pullwork-rows.test.ts)");
  assert.deepEqual(labelAfterCreate("create", arguments_, { owner: "worker-3", branch: null }), []);
});

/**
 * A run function that must never be called: a claim that reaches GitHub through its run fails the test.
 * @param command the command the claim tried to run
 */
const noGh = (command: string): string => { throw new Error(`a claim reached \`${command}\` through its run: GitHub is the code host's`); };

test("#2403: `row-claim` creates `session:worker-<n>` before adding it, so the first use of an address never fails", () => {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  host.rowsWorld.rows.set(2403, fakeRow(host.rowsWorld, 2403, { title: "A row", labels: [], body: "## Region\n\nNo file declared here.\n\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\nTRUE ALREADY\n", onBoard: true }));
  const asked: string[] = [];
  const watched = Object.fromEntries(Object.entries(host.rows).map(([name, member]) => [name, typeof member === "function" ? (...arguments_: unknown[]) => {
      const request = (arguments_[0] ?? {}) as RowsRequest;
      if (name === "ensureLabelIn" && request.name === "session:worker-12") asked.push("created");
      if (name === "setRowLabels" && request.labels?.includes("session:worker-12")) asked.push("added");
      return (member as HostMember).apply(host.rows, arguments_);
    } : member]));
  substituteCodeHost({ ...host, rows: watched as unknown as typeof host.rows });
  const got = claimRow(2403, "worker-12", { run: noGh as never, moveStatus: () => ({ moved: true }), branch: "agent/x-2403" });
  assert.equal(got.claimed, true);
  assert.deepEqual(asked, ["created", "added"], "created, then added");
  assert.ok(host.rowsWorld.labelsCreated.includes("session:worker-12"), "and created for the row's repository");
  assert.deepEqual([...present(host.rowsWorld.rows.get(2403), "the row numbered 2403 of the host").labels].toSorted(compareCodeUnits), [CLAIM_LABEL, "session:worker-12", STARTED_LABEL].toSorted(compareCodeUnits), "the row carries the claim, the session's label and started");
});
