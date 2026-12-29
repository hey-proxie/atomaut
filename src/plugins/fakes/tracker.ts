// @ts-check
/**
 * The in-memory tracker (A11-158): the reference that passes `runTrackerConformance`, and what core's tests use in place of Linear.
 * IT HOLDS TICKETS AND NOTHING ELSE. A test seeds them (`seed`), and reads what the board did to them (`ticketOf`, `comments`, `calls`) rather than what core believes it did.
 * It implements every optional operation but `runFiling`, so a test of the board's planning, ordering or completion has a tracker that takes part; a test of a tracker that has none builds
 * its own object, which is a `TicketSource` too.
 */
import { DEFAULT_KEYWORDS } from "../contracts/tracker-records.ts";
import type { Ticket } from "../contracts/tracker-records.types.ts";
import { writesOf } from "./tickets/tracker-board-writes.ts";
import { testControlsOf } from "./tickets/tracker-controls.ts";
import { filingOf } from "./tickets/tracker-filing.ts";
import { labelledReadOf, projectReadsOf, readsOf } from "./tickets/tracker-reads.ts";
import { setupOf } from "./tickets/tracker-setup.ts";
import { fakeStoresOf } from "./tickets/tracker-stores.ts";
import { upkeepControlsOf, upkeepOf } from "./tickets/tracker-upkeep.ts";
import type { FakeTicketSource } from "./tracker.types.ts";

export { fakeTicket } from "./tickets/tracker-fake-ticket.ts";
export { FAKE_STATES } from "./tickets/tracker-states.ts";
export { FAKE_TRACKER_WRITING } from "./tickets/tracker-writing.ts";

export function createFakeTracker(seed: readonly Ticket[] = []) {
  const fake = fakeStoresOf(seed);
  const { held, comments, calls, claimed, relations, filing, plan, created, hold } = fake;
  const source: FakeTicketSource = { ...readsOf(held, calls, comments), ...projectReadsOf(held), ...labelledReadOf(held, calls), ...writesOf(held, comments, claimed), ...filingOf({ held, filing, relations, hold, created }), ...upkeepOf(held, plan, relations), setup: setupOf({ held, filing, created, hold }), keywords: DEFAULT_KEYWORDS };
  return Object.assign(source, upkeepControlsOf(held, plan), testControlsOf(fake));
}
