/** HEY-487: the port starts a reviewer with the board's temporary base and the memory folders' place. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { reviewingHelpers } from "../../../src/plugins/handed-to-plugins/reviewing-helpers.ts";
import { loadReviewerGate } from "../../../src/ticket-mode/reviewer-port/reviewer-port.ts";
import { atomicReviewerPort } from "../port.ts";
import { answeredReviewDiff } from "../review-diff.test.support.ts";
import { claiming, ghFor, herdr, PR_URL } from "./port-fixture.ts";

test("HEY-487: the reviewer's start is given the memory folders' place beside its temporary base", async () => {
  await loadReviewerGate();
  const given: unknown[][] = [];
  const herd = herdr(new Map());
  const { codeHost, mint } = claiming(ghFor({ head: "h1" }));
  const memoryFolders = { base: "/dev/shm/atomaut-1", preload: "/state/preloads/memory-folder-1.cjs" };
  const reviewing = reviewingHelpers({ session: "tickets", run: herd.run, runAsync: async (commandArguments) => herd.run(commandArguments), codeHost: () => codeHost, clones: {}, instance: "work", heads: new Map(), tmpBase: "/tmp/base", memoryFolders });
  const port = atomicReviewerPort(reviewing, {
    mint,
    reviewDiff: answeredReviewDiff().reviewDiff,
    checkout: async () => ({ path: "/work/pr-7", head: "h1" }),
    spawn: async (order, _agents, options) => { given.push([options.tmpBase, options.memoryFolders]); return { label: order.session, workspace: "w7", profile: { kind: "codex", model: "m", effort: "e" } }; },
  });
  await port.start({ pr: PR_URL, head: "h1" });
  assert.deepEqual(given, [["/tmp/base", memoryFolders]]);
});
