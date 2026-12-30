/**
 * agent-org#484 (Phase 0 of a11ign/a11ign#4505, ADR 0046): THE TICKET PORT'S GITHUB ADAPTER, moved into the GitHub plugin by A11-160. The adapter makes the `gh` calls the gate made before (a read, a comment,
 * a label edit and a board Status), against a stub `run`. What core owns that it reads (the project's labels and board) is `RowsHelpers`, which core builds and these tests take as core builds it.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../../src/lib/present.ts";
import { githubTicketAdapter, isItemRead, issue, ROW, SCOPE, stub } from "./adapter/adapter.test.support.ts";

test("#484 adapter: readItem asks ONE graphql call for the issue and returns the port's own vocabulary", () => {
  const { run, calls } = stub([{ when: isItemRead, reply: JSON.stringify(issue({ labels: ["in-progress", "lane:any", "answer:ceo", "out-of-release", "needs-triage"], status: "In progress",
    body: "Not-before: 2026-10-20\nWaiting-for: closed #4510\n" })) }]);
  const item = present(githubTicketAdapter({ run, scope: SCOPE }).readItem(ROW), "the ticket item at the row");
  assert.equal(calls.length, 1, "one call");
  assert.deepEqual(calls[0].slice(0, 2), ["api", "graphql"]);
  assert.ok(calls[0].includes("owner=a11ign") && calls[0].includes("name=agent-org") && calls[0].includes("number=484"), `aimed at the row: ${calls[0].join(" ")}`);
  assert.equal(item.state, "in-progress");
  assert.deepEqual([...item.flags].toSorted((a, b) => (a < b ? -1 : Number(a > b))), ["answer-owed:ceo", "lane:any", "out-of-release"], "labels become flags; a label that is not one is not carried");
  assert.deepEqual(item.relations.blockedBy.map((r) => `${r.scope}#${r.id}`), [`${SCOPE}#9`], "a CLOSED blocker is not a blocker");
  assert.deepEqual(item.relations.parent, { tracker: "github", scope: "a11ign/a11ign", id: 4505 });
  assert.deepEqual(item.relations.linkedChanges, [{ host: "github", id: `${SCOPE}#700` }]);
  assert.equal(item.relations.notBefore, "2026-10-20");
  assert.ok(item.relations.waitingFor.some((w) => w.includes("4510")), `the wait is data: ${item.relations.waitingFor.join("|")}`);
  assert.equal(item.events[0].kind, "item-opened");
});

test("#484 adapter: a refused, errored or other-scope read is `null`, never an empty item", () => {
  const refuse = githubTicketAdapter({ scope: SCOPE, run: () => { throw new Error("HTTP 403"); } });
  assert.equal(refuse.readItem(ROW), null);
  const errored = githubTicketAdapter({ scope: SCOPE, run: () => JSON.stringify({ ...issue(), errors: [{ message: "boom" }] }) });
  assert.equal(errored.readItem(ROW), null, "errors beside data are refused (#555)");
  const wrongScope = stub([]);
  assert.equal(githubTicketAdapter({ run: wrongScope.run, scope: SCOPE }).readItem({ ...ROW, scope: "other/repo" }), null);
  assert.equal(wrongScope.calls.length, 0, "an item of another scope is not read through this adapter, and no call is made");
  const healthy = githubTicketAdapter({ scope: SCOPE, run: () => JSON.stringify(issue()) });
  assert.equal(healthy.readItem(ROW)?.state, "ready");
});
