import assert from "node:assert/strict";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { NO_MARKS } from "../board-filing/held/marks.ts";
import { placesOf } from "./places.ts";
import { ASKS_SINCE } from "./proposal.ts";
import { questionsOf } from "./questions.ts";
import { leftoversOf } from "./read.ts";
import { marked, sharedReasons } from "./reasons.ts";
import { foundBy, REPLAYED } from "./replay.fixtures.test.support.ts";

/** The three tickets have no parent on record here: the replay gives them one made-up parent, `A11-1`. */
const leftovers = REPLAYED.flatMap((ticket) => leftoversOf(foundBy(ticket)).map((found) => marked(found, ticket.toUpperCase())));
const shared = sharedReasons(placesOf(leftovers));

const EXPECTED = [
  ["18104 formFields 7", "A11-1224"],
  ["18107 stops 28", "A11-1224"],
  ["18109 stops 15, field 0", "A11-1224"],
  ["18135 stops 134", "A11-1224"],
  ["18174 links 47, 87, 88", "A11-1200 A11-1224"],
  ["18627 links 51, 52", "A11-1185 A11-1200 A11-1224"],
  ["18660 formFields 0, 6", "A11-1200 A11-1224"],
  ["18686 field 0", "A11-1224"],
];

test("the real results come out as one proposal: 8 places, 13 units, 3 tickets, every place open", () => {
  assert.equal(shared.length, 1);
  const [{ kind, places }] = shared;
  assert.equal(kind, "timing");
  assert.deepEqual(places.map(({ name, tickets }) => [name, tickets.join(" ")]).toSorted((a, b) => compareCodeUnits(a[0], b[0])), EXPECTED);
  assert.ok(places.every(({ open }) => open));
  assert.equal(placesOf(leftovers).filter(({ timing }) => timing).reduce((sum, { units }) => sum + units, 0), 13);
  const [proposal] = questionsOf([{ v: 1, ticket: "A11-1185", parent: "A11-1", at: 1, endedAt: ASKS_SINCE, pulls: [], leftovers, shared }], NO_MARKS);
  assert.deepEqual(proposal.tickets, ["A11-1185", "A11-1200", "A11-1224"]);
  assert.equal(proposal.title, "8 places give timing as the reason (A11-1185, A11-1200, A11-1224): is it one cause?");
});

test("the unrelated places are left out of it", () => {
  const names = shared.flatMap(({ places }) => places.map(({ name }) => name)).join("; ");
  for (const unrelated of ["18120", "18124", "18166", "18150", "18149", "18660 stops 12", "18153", "18634", "18513", "18102", "18114", "18133", "18519", "18521", "18602", "18142", "18151", "18180", "menu link"]) {
    assert.ok(!names.includes(unrelated), unrelated);
  }
});

test("the pull requests' bodies add no place", () => {
  for (const ticket of REPLAYED) assert.deepEqual(leftoversOf({ ...foundBy(ticket), sections: [] }), [], ticket);
});
