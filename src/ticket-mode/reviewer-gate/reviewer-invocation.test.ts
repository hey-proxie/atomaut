/** How a Codex reviewer is started: read-only for an outside pull request (#1311), with a writable memory folder for an inside one (HEY-487). */
import assert from "node:assert/strict";
import { test } from "node:test";

import { INSIDE, OUTSIDE } from "../../review/review-trust.ts";
import { paneEnvironment, startInvocation } from "./reviewer-invocation.ts";
import type { StartOrder } from "./reviewer-invocation.types.ts";

const ORDER: StartOrder = { session: "reviewer-12", cause: "draft-awaiting-verdict", trust: INSIDE };

/** The arguments of the agent start for `order`. */
function argumentsFor(order: Partial<StartOrder>): string[] {
  const made = startInvocation({ ...ORDER, ...order }, "reviewer-12", "w1:p1");
  assert.ok("args" in made, JSON.stringify(made));
  return made.args;
}

test("HEY-487: an inside reviewer with a memory folder is started with the folder as a writable one", () => {
  const arguments_ = argumentsFor({ memoryFolder: "/dev/shm/atomaut-1/run-t-reviewer-12" });
  assert.equal(arguments_[arguments_.indexOf("--add-dir") + 1], "/dev/shm/atomaut-1/run-t-reviewer-12", arguments_.join(" "));
});

test("HEY-487: no writable folder is added for a reviewer without one, or for an outside one", () => {
  assert.ok(!argumentsFor({}).includes("--add-dir"));
  assert.ok(!argumentsFor({ trust: OUTSIDE, memoryFolder: "/dev/shm/atomaut-1/run-t-reviewer-12" }).includes("--add-dir"));
});

test("#1311: a reviewer of an outside pull request is started read-only, in a pane with no account; an inside one is not", () => {
  const outside = argumentsFor({ trust: OUTSIDE });
  assert.deepEqual(outside.filter((argument) => argument.startsWith("sandbox_mode=")), ['sandbox_mode="read-only"']);
  assert.ok(!argumentsFor({}).includes('sandbox_mode="read-only"'), "the control: an inside one keeps its writable sandbox");
  assert.deepEqual(paneEnvironment("reviewer-12", OUTSIDE, { cwd: "/r/reviewer-12", env: { GH_TOKEN: "t" }, nodeOptions: "" }), { NODE_OPTIONS: "--max-old-space-size=5120", A11Y_REVIEWER_SESSION: "reviewer-12" });
  assert.equal(paneEnvironment("reviewer-12", INSIDE, { cwd: "/r/reviewer-12", env: { GH_TOKEN: "t" } }).GH_TOKEN, "t");
});

test("HEY-610: a reviewer's pane states the heap its Node programs take under the review's memory cap, inside and outside", () => {
  for (const trust of [INSIDE, OUTSIDE]) assert.equal(paneEnvironment("reviewer-12", trust, { cwd: "/r/reviewer-12", env: {}, nodeOptions: "" }).NODE_OPTIONS, "--max-old-space-size=5120");
});

test("HEY-610: the flags the pane would have had are kept, and the review's heap comes after them", () => {
  const given = paneEnvironment("reviewer-12", INSIDE, { cwd: "/r/reviewer-12", env: {}, nodeOptions: "--use-env-proxy" });
  assert.equal(given.NODE_OPTIONS, "--use-env-proxy --max-old-space-size=5120");
});
