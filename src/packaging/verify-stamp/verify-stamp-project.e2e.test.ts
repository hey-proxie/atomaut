/**
 * One list of cases, run against a real project and the in-memory one (`verify-stamp-project.test.support.ts`), so the stand-in the unit tests use cannot drift.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { BODY, memoryProject, realProject } from "./verify-stamp-project.test.support.ts";
import type { StampProject } from "./verify-stamp-project.test.support.types.ts";

/**
 * What the project answers, with the folders and commits named so that the two can be compared.
 * @param project the project asked
 */
function answers(project: StampProject) {
  const first = project.commit("one");
  const read = (body = BODY) => project.read({ dir: project.author, body });
  const none = read();
  project.stamp(first);
  const green = read();
  const otherBody = read(`${BODY}\n\nan edit after the stamp`);
  const second = project.commit("two");
  const stale = read();
  project.stamp(second, { steps: { ts: "fail", agentOrg: "" } });
  const red = read();
  const named = JSON.stringify({ none, green, otherBody, stale, red });
  return JSON.parse(named.replaceAll(first.slice(0, 9), "<first>").replaceAll(second.slice(0, 9), "<second>"));
}

test("CONTRACT: the in-memory project answers the verify check as a real one does", () => {
  const real = answers(realProject());
  assert.deepEqual(answers(memoryProject()), real);
  assert.equal(real.green.state, "green");
  assert.deepEqual(real.stale.reasons, ["the stamp is for head <first>, this is <second>"]);
  assert.deepEqual(real.red.reasons, ["step ts: fail", "step agentOrg: did not run"]);
});
