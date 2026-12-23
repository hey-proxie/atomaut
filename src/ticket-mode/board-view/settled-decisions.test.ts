// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a pure function over a run; nothing is spawned
/** module: HEY-325 -- the card says why a Decisions round ended without a worker, while the approval it speaks of stands */
import assert from "node:assert/strict";
import { test } from "node:test";
import { settledDecisionsLine } from "./settled-decisions.ts";
import type { ViewEntry } from "./view-types-and-filters.ts";

const URL = "https://github.com/a11ign/lab/pull/1";
const OTHER = "https://github.com/a11ign/lab/pull/2";
const HEAD = "8b3d0ba9d1b24e3b";
const LINE = "Decisions round ended without a worker: the reviewer read the decision and approved";

const run = (over: Partial<ViewEntry> = {}, urls: readonly string[] = [URL]): ViewEntry => ({
  ticket: { key: "NBF-1" }, phase: "finished", outcome: { kind: "reviewed", prs: urls.map((url) => ({ repo: "lab", url })) },
  decisionsSettled: { pulls: urls.map((url) => ({ url, head: HEAD })) }, ...over,
});

test("HEY-325: the line names the approved head, before and after the pull request's head is read", () => {
  assert.equal(settledDecisionsLine(run()), `${LINE} 8b3d0ba9`);
  assert.equal(settledDecisionsLine(run({ pullHeads: { [URL]: { head: HEAD, approved: true } } })), `${LINE} 8b3d0ba9`);
});

test("HEY-325: each pull request is named when there is more than one", () => {
  assert.equal(settledDecisionsLine(run({}, [URL, OTHER])), `${LINE} a11ign/lab #1 at 8b3d0ba9 and a11ign/lab #2 at 8b3d0ba9`);
});

test("HEY-325: the line goes at a new head, once the pull request merges or closes, and is never there on another run", () => {
  assert.equal(settledDecisionsLine(run({ pullHeads: { [URL]: { head: "another", approved: true } } })), null);
  for (const state of ["merged", "closed"]) assert.equal(settledDecisionsLine(run({ pullStates: { [URL]: state } })), null);
  assert.equal(settledDecisionsLine(run({ decisionsSettled: undefined })), null);
});
