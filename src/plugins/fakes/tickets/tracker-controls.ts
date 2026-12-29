// @ts-check
/**
 * What a test does with the fake tracker beyond the contract: it seeds tickets, changes what a person would change, and reads what the board did.
 */

import type { PullState, Ticket, TicketComment } from "../../contracts/tracker-records.types.ts";
import type { FakeFiling } from "./tracker-filing.types.ts";
import { completedBy, heldOf } from "./tracker-held.ts";
import type { Completion, Tickets } from "./tracker-held.types.ts";
import type { FakeRecords, FakeStores, HoldTicketInStores } from "./tracker-stores.types.ts";

/**
 * The controls a test has over the fake tracker's stores: what it seeds, changes and reads.
 * @param fake the stores the controls read and write
 */
export function testControlsOf(fake: FakeStores) {
  const { held, hold } = fake;
  return { ...priorityControlOf(held), ...ticketControlsOf(held, hold), ...attachmentControlsOf(held), ...completionAndClaimControlsOf(held), ...recordControlsOf(fake) };
}

function ticketControlsOf(held: Tickets, hold: HoldTicketInStores) {
  return {
    seed: hold,
    ticketOf: (key: string): Ticket | undefined => held.get(key)?.ticket,
    linkPull(key: string, url: string, state: PullState) {
      heldOf(held, key).pulls[url] = state;
    },
    titlePull(key: string, url: string, title: string) {
      heldOf(held, key).titles[url] = title;
    },
  };
}

function attachmentControlsOf(held: Tickets) {
  return {
    attach(key: string, file: string, text = "") {
      heldOf(held, key).files.push({ name: file, text });
    },
    discuss(key: string, comment: TicketComment) {
      heldOf(held, key).discussion.push(comment);
    },
  };
}

function completionAndClaimControlsOf(held: Tickets) {
  return {
    completeAs(key: string, by: Completion["by"]) {
      const entry = heldOf(held, key);
      Object.assign(entry, completedBy(entry, by));
    },
    setClaimant(key: string, claimant: string | undefined) {
      heldOf(held, key).claimant = claimant;
    },
  };
}

function recordControlsOf(records: FakeRecords) {
  return {
    setFiling(change: Partial<FakeFiling>) {
      Object.assign(records.filing, change);
    },
    relations: records.relations,
    comments: records.comments,
    created: records.created,
    claimed: records.claimed,
    calls: records.calls,
  };
}

/** The control over the priority of the tickets of `held`: `setPriority` sets one as a person would in the tracker (HEY-312), numbered as `Ticket.priority` is. */
const priorityControlOf = (held: Tickets) => ({
  setPriority: (key: string, priority: number): void => {
    const entry = heldOf(held, key);
    entry.ticket = { ...entry.ticket, priority };
  },
});
