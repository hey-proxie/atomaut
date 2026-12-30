/** A review run that ended needs-human keeps its pull requests in `review`, as `pullsOf` reads them for an outcome that is not a result. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { TICKETS } from "../board-view/view-entries-fixture.ts";
import { childrenNote, isParentTicket, openChildCount, workItems } from "../board-view/view-types-and-filters/pick-filters.ts";
import { isSelectable } from "../board-view/view-types-and-filters/ticket-tree.ts";

test("A11-76: a ticket the tracker says has open sub-issues is a parent: not selectable, not work, and counted; with none open it is ordinary again", () => {
  const epic = { ...TICKETS[0], children: ["NBF-2", "NBF-3"] };
  const settled = { ...TICKETS[0], children: [] };
  assert.equal(isParentTicket(epic), true);
  assert.equal(openChildCount(epic), 2);
  assert.equal(childrenNote(epic), "Parent · 2 open sub-issues");
  assert.equal(childrenNote({ ...epic, children: ["NBF-2"] }), "Parent · 1 open sub-issue");
  assert.equal(isSelectable(epic, []), false, "never picked, even with none of its sub-issues in the list");
  assert.deepEqual(workItems([epic, TICKETS[1]]).map((x) => x.key), [TICKETS[1].key]);
  assert.equal(isParentTicket(settled), false);
  assert.equal(isSelectable(settled, []), true);
  assert.equal(isParentTicket(TICKETS[1]), false, "a ticket read without sub-issues is ordinary");
});
