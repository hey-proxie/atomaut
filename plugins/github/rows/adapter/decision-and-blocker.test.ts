/** A posted decision's header and the blocked-by edge. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { ItemRef } from "../../../../src/ticket-port/port.types.ts";
import { githubTicketAdapter, ROW, SCOPE, stub } from "./adapter.test.support.ts";

test("#484 adapter: postDecision is ONE `issue comment` whose body ends in the role and run, and returns the comment id", () => {
  const { run, calls } = stub([{ when: (a) => a[0] === "issue" && a[1] === "comment",
    reply: `https://github.com/${SCOPE}/issues/484#issuecomment-4417\n` }]);
  const id = githubTicketAdapter({ run, scope: SCOPE }).postDecision(ROW, { role: "ceo", runId: "run-7", kind: "ruling", text: "The interface is ruled.\n" });
  assert.equal(id, "4417");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 5), ["issue", "comment", "484", "--repo", SCOPE]);
  assert.equal(calls[0][5], "--body");
  const lines = calls[0][6].split("\n");
  assert.equal(lines[0], "The interface is ruled.");
  assert.equal(lines.at(-1), "<!-- decided-by: ceo run: run-7 -->", "the LAST line is plugins/github/wrapper/gh's own grammar, so the wrapper does not stamp it twice (agent-org#486)");
  assert.ok(lines.includes("<!-- decision-kind: ruling -->"));
});

test("#484 adapter: a header that cannot be written truthfully is refused before any call", () => {
  const { run, calls } = stub([]);
  const adapter = githubTicketAdapter({ run, scope: SCOPE });
  for (const bad of [{ role: "", runId: "r" }, { role: "ceo --> <!--", runId: "r" }, { role: "ceo", runId: "x".repeat(65) }]) {
    assert.throws(() => adapter.postDecision(ROW, { kind: "ruling", text: "t", ...bad }), /must be 1-64 characters/);
  }
  assert.equal(calls.length, 0, "nothing was sent");
});

/** A blocker in ANOTHER repository from the row: a native edge may cross repositories. */
const BLOCKER: ItemRef = { tracker: "github", scope: "a11ign/a11ign", id: 7 };
const EDGE_ANSWERS = (id: string, post: string | Error) => [
  { when: (arguments_: string[]) => arguments_.includes("--jq"), reply: id },
  { when: (arguments_: string[]) => arguments_.includes("--method"), reply: post },
];

test("#921 POSITIVE CONTROL: addBlocker reads the blocker's database id in ITS repository, then POSTs the edge on the item's, and writes nothing else", () => {
  const { run, calls } = stub(EDGE_ANSWERS("707\n", ""));
  githubTicketAdapter({ run, scope: SCOPE }).addBlocker(ROW, BLOCKER);
  assert.deepEqual(calls, [
    ["api", "repos/a11ign/a11ign/issues/7", "--jq", ".id"],
    ["api", "--method", "POST", "repos/a11ign/agent-org/issues/484/dependencies/blocked_by", "-F", "issue_id=707"],
  ], "the edge is native (`blocked_by`), keyed by the database id, and each side is named by its own repository");
});

test("#921 NEGATIVE CONTROL: addBlocker throws, and POSTs no edge, when the blocker cannot be read or its id is not a number (twin: a readable id is written)", () => {
  const refused = stub([{ when: (arguments_: string[]) => arguments_.includes("--jq"), reply: new Error("HTTP 404") }]);
  assert.throws(() => githubTicketAdapter({ run: refused.run, scope: SCOPE }).addBlocker(ROW, BLOCKER), /HTTP 404/);
  assert.ok(refused.calls.every((arguments_) => !arguments_.includes("--method")), "no edge is POSTed without the id");
  const blank = stub(EDGE_ANSWERS("\n", ""));
  assert.throws(() => githubTicketAdapter({ run: blank.run, scope: SCOPE }).addBlocker(ROW, BLOCKER), /database id of a11ign\/a11ign#7, so no edge was written/);
  assert.equal(blank.calls.length, 1, "nothing is POSTED after an id that is not a number");
  const readable = stub(EDGE_ANSWERS("707\n", ""));
  assert.doesNotThrow(() => githubTicketAdapter({ run: readable.run, scope: SCOPE }).addBlocker(ROW, BLOCKER), "twin: the same call with a readable id returns");
});

test("#921 NEGATIVE CONTROL: a refused POST THROWS, so the caller falls back to a label (twin: an accepted POST returns)", () => {
  const refused = stub(EDGE_ANSWERS("707\n", new Error("HTTP 422: Validation Failed")));
  assert.throws(() => githubTicketAdapter({ run: refused.run, scope: SCOPE }).addBlocker(ROW, BLOCKER), /HTTP 422/);
  const accepted = stub(EDGE_ANSWERS("707\n", ""));
  assert.doesNotThrow(() => githubTicketAdapter({ run: accepted.run, scope: SCOPE }).addBlocker(ROW, BLOCKER));
});

test("#921 NEGATIVE CONTROL: addBlocker refuses an item that is not GitHub's, by name, and asks `gh` nothing", () => {
  const { run, calls } = stub([]);
  assert.throws(() => githubTicketAdapter({ run, scope: SCOPE }).addBlocker({ ...ROW, tracker: "jira" }, BLOCKER), /only github items can be linked, got jira and github/);
  assert.equal(calls.length, 0);
});
