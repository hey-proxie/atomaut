import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { forgetActivation } from "../../plugins/active.ts";
import { addressed } from "../../ticket-mode/seat-prompt/delivered-text.ts";

test("the woken session is told its own name, because the order's command asks for it", () => {
  const got = addressed({ session: "engineers", prompt: "claim it with --session=<you>" }, "worker-capture");
  assert.match(got, /You are `worker-capture`/);
  assert.match(got, /--session=worker-capture/,
    "`<you>` must be SUBSTITUTED, not merely explained -- an agent handed a placeholder still has to "
    + "edit the command, and the first engineer woken by this system stopped and asked a human instead");
  assert.doesNotMatch(got, /<you>/, "no placeholder may survive into the prompt");
});

test("the woken session is told not to wait on a human, and who to ask instead", () => {
  const got = addressed({ session: "engineers", prompt: "do the thing" }, "worker-judge");
  assert.match(got, /nobody is at this terminal/);
  assert.match(got, /product-manager/,
    "agent-practices routes row questions to product-manager; an agent that blocks on a human it cannot "
    + "reach has stopped, which is the failure this whole design exists to avoid");
});

test("the order's own text survives intact -- the prefix adds, never replaces", () => {
  const got = addressed({ session: "reviewer", prompt: "Draft #1630 needs a verdict." }, "reviewer");
  assert.ok(got.includes("Draft #1630 needs a verdict."));
});

afterEach(() => forgetActivation());
