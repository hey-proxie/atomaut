/** A state change as the label edit and the board Status it writes. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { githubTicketAdapter, isItemRead, issue, ROW, SCOPE, stub } from "./adapter.test.support.ts";

test("#484 adapter: changeState is ONE label edit, then the board Status, and says it changed something", () => {
  const { run, calls } = stub([
    { when: isItemRead, reply: JSON.stringify(issue({ labels: ["ready", "lane:any"], status: "Ready" })) },
    { when: (a) => a[0] === "issue" && a[1] === "edit", reply: "" },
    { when: (a) => a[0] === "project" && a[1] === "item-edit", reply: "" },
  ]);
  const changed = githubTicketAdapter({ run, scope: SCOPE }).changeState(ROW, { state: "in-progress", addFlags: ["answer-owed:ceo"], removeFlags: ["lane:any"] });
  assert.equal(changed, true);
  assert.deepEqual(calls.map((c) => c.slice(0, 2).join(" ")), ["api graphql", "issue edit", "project item-edit"], "read, ONE edit, the Status last");
  assert.deepEqual(calls[1], ["issue", "edit", "484", "--repo", SCOPE, "--add-label", "in-progress,answer:ceo", "--remove-label", "ready,lane:any"],
    "the add and the remove are ONE edit; the old state label leaves with the new one's arrival");
  assert.deepEqual(calls[2].slice(-4), ["--field", "Status", "--value", "In progress"], "the same call `moveProjectStatus` makes");
  assert.ok(calls[2].includes(`https://github.com/${SCOPE}/issues/484`));
});

test("#484 adapter: changeState to the state the item is already in writes nothing and returns false", () => {
  const { run, calls } = stub([{ when: isItemRead, reply: JSON.stringify(issue({ labels: ["ready"], status: "Ready" })) }]);
  const adapter = githubTicketAdapter({ run, scope: SCOPE });
  assert.equal(adapter.changeState(ROW, { state: "ready" }), false);
  assert.equal(adapter.changeState(ROW, {}), false, "an empty change is not a change");
  assert.equal(calls.filter((c) => c[0] !== "api").length, 0, "no write was made");
  assert.throws(() => adapter.changeState(ROW, { state: "parked" }), /no answer for/);
});

test("#484 adapter: a changeState whose read failed throws and writes nothing", () => {
  const { run, calls } = stub([{ when: isItemRead, reply: new Error("HTTP 502") }]);
  assert.throws(() => githubTicketAdapter({ run, scope: SCOPE }).changeState(ROW, { state: "ready" }), /could not read/);
  assert.equal(calls.length, 1);
});
