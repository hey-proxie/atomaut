/** HEY-206: the board is told of each move of a ticket that the tracker took, so it reads where the ticket stands again. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { holdDecisions, releaseDecisions } from "../decisions/decisions-lock.ts";
import { trackerWriteRoute } from "./tracker-write-route.ts";

const MOVE = { state: "In Progress", reason: "the review needs an answer", confirm: true };

/** Ask for the move while another write holds the ticket's Decisions, and release them however it goes. */
async function assertBusyMoveTellsNothing(): Promise<void> {
  try {
    assert.equal(holdDecisions("A11-1"), true);
    assert.deepEqual(await movedKeys(MOVE), [409, []]);
  } finally {
    releaseDecisions("A11-1");
  }
}

/** The route's status for a move of A11-1 asked with `body`, under a lower-case key, and the keys the board was told moved. */
async function movedKeys(body: Record<string, unknown>): Promise<[number, string[]]> {
  const told: string[] = [];
  const source = caseless(createFakeTracker([fakeTicket("A11-1", { team: "A11" })]));
  const answer = await trackerWriteRoute({ source, now: () => 0, moved: (key) => void told.push(key) }, { method: "POST", path: "/api/tracker/a11-1/state", body });
  return [present(answer, "the answer to the tracker state write")[0], told];
}

/** `tracker` matching a ticket's key without regard to case, as Linear does: every operation is given the key upper-cased. */
function caseless(tracker: TicketSource): TicketSource {
  return Object.fromEntries(Object.entries(tracker).map(([name, operation]) => [name,
    typeof operation === "function" ? (key: string, ...rest: unknown[]) => Reflect.apply(operation, tracker, [typeof key === "string" ? key.toUpperCase() : key, ...rest]) : operation])) as TicketSource;
}

test("HEY-206: the board is told of a move the tracker took, under the ticket's key, and of no move that was refused or unconfirmed", async () => {
  assert.deepEqual(await movedKeys(MOVE), [200, ["A11-1"]]);
  assert.deepEqual(await movedKeys({ ...MOVE, state: "Nowhere" }), [502, []]);
  assert.deepEqual(await movedKeys({ ...MOVE, confirm: false }), [400, []]);
});

test("HEY-206: the board is told of no move whose decision cannot be recorded", async () => {
  await assertBusyMoveTellsNothing();
});
