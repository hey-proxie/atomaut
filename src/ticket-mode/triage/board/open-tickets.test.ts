/**
 * HEY-675: the open tickets a run is shown are those listed to the board and those waiting with its label, each once.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { fakeTicket } from "../../../plugins/fakes/tracker.ts";
import { openTicketsOf } from "./open-tickets.ts";

const source = {
  assigned: async () => [fakeTicket("A11-1", { title: "one" }), fakeTicket("A11-2", { title: "two" })],
  labelled: async (label: string) => (label === "Ticket mode" ? [fakeTicket("A11-2", { title: "two" }), fakeTicket("A11-3", { title: "three" })] : []),
};

test("both lists are joined, each ticket once, and with no label only the listed ones", async () => {
  assert.deepEqual(await openTicketsOf(source, "Ticket mode"), [{ key: "A11-1", title: "one" }, { key: "A11-2", title: "two" }, { key: "A11-3", title: "three" }]);
  const unlabelled = await openTicketsOf(source, null);
  const listedOnly = await openTicketsOf({ assigned: source.assigned }, "Ticket mode");
  assert.deepEqual([unlabelled.map(({ key }) => key), listedOnly.length], [["A11-1", "A11-2"], 2]);
});
