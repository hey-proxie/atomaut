/** HEY-487: an inside Codex reviewer's sandbox is let write its memory folder. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { INSIDE, OUTSIDE } from "../../review/review-trust.ts";
import { startInvocation } from "./reviewer-invocation.ts";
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
