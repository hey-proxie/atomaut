/** HEY-553: the port starts a reviewer with what the board scopes its pane with. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { reviewingHelpers } from "../../../src/plugins/handed-to-plugins/reviewing-helpers.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { atomicReviewerPort } from "../port.ts";
import { answeredReviewDiff } from "../review-diff.test.support.ts";
import { claiming, ghFor, herdr, PR_URL } from "./port-fixture.ts";

/** A scoping that does nothing: the port only hands it on. */
const scopeNothing = async (): Promise<void> => {};

test("HEY-553: the reviewer's start is given the board's scopePane", async () => {
  await loadReviewerGate();
  const given: unknown[] = [];
  const herd = herdr(new Map());
  const { codeHost, mint } = claiming(ghFor({ head: "h1" }));
  const scopePane = scopeNothing;
  const reviewing = reviewingHelpers({ session: "tickets", run: herd.run, runAsync: async (commandArguments) => herd.run(commandArguments), codeHost: () => codeHost, clones: {}, instance: "work", heads: new Map(), scopePane });
  const port = atomicReviewerPort(reviewing, {
    mint,
    reviewDiff: answeredReviewDiff().reviewDiff,
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }),
    spawn: async (order, _agents, options) => { given.push(options.scopePane); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
  });
  await port.start({ pr: PR_URL, head: "h1" });
  assert.deepEqual(given, [scopePane]);
});
