// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, git and the clock are all injected; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { PR_URL, H2, verdictPort } from "./port-fixture.ts";

test("settled reads the reviewer for its head: working while its agent works, still working on one idle read or an unknown one, and gone when herdr lists none for the head", async () => {
  await loadReviewerGate();
  const status = new Map([["reviewer-7", "working"]]);
  const made = verdictPort(temporaryDirectory("reviewer-settled-"), { status });
  const ref = { pr: PR_URL, head: "h1" };
  assert.equal(await made.port.settled(ref), "working");
  status.set("reviewer-7", "idle");
  assert.equal(await made.port.settled(ref), "working", "A11-519: one idle read may be a pause in a turn; settled.test.ts drives the clock to the end of one");
  status.set("reviewer-7", "unknown");
  assert.equal(await made.port.settled(ref), "working", "nor is an unknown read: `unknown` alone is never ended");
  status.delete("reviewer-7");
  assert.equal(await made.port.settled(ref), "gone");
  assert.equal(await made.port.settled({ pr: PR_URL, head: H2 }), "gone", "and for a head it was not started for");
});

test("reprompt sends the gate's verdict prompt to the seat's agent again, naming the head", async () => {
  await loadReviewerGate();
  const made = verdictPort(temporaryDirectory("reviewer-prompt-"));
  assert.deepEqual(await made.port.reprompt({ pr: PR_URL, head: "h1" }), { prompted: true });
  const prompt = made.herd.calls.find((arguments_) => arguments_.includes("prompt"))!;
  assert.deepEqual(prompt.slice(0, 5), ["--session", "tickets", "agent", "prompt", "reviewer-7"]);
  assert.ok(prompt[5].includes("`h1`"), "the prompt names the head it is for");
});
