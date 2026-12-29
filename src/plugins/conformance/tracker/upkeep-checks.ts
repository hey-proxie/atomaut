// @ts-check
/** The checks of the upkeep operations: the ticket count, the closed tickets and the archive. */

import { present } from "../../../lib/present.ts";
import { expect, isObject, isString } from "../suite.ts";
import type { Conditional } from "../suite.types.ts";
import type { Subject } from "../tracker.types.ts";
import { needing, optional, throws } from "./conditional-checks.ts";
import { expectTicket } from "./ticket-shape.ts";

const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0;

/**
 * Contract 1.11's upkeep (A11-535), each checked only where the source has it: the count's and the closed list's shapes, that no ticket listed closed after the time it was asked for, and, where the probe names a closed
 * ticket, that archiving it twice is no error and leaves it read by key and out of the closed list. The archive runs last.
 */
export const UPKEEP: Readonly<Record<string, Conditional<Subject>>> = {
  "activeTicketCount answers a count, and a limit or null": optional("activeTicketCount", async ({ source }) => {
    const count = await source.activeTicketCount();
    expect(isObject(count) && isCount(count.active), "activeTicketCount() must resolve { active } as a whole number of tickets");
    expect(count.limit === null || (Number.isSafeInteger(count.limit) && (count.limit as number) > 0), "activeTicketCount()'s limit must be a whole number above 0, or null for a plan with none");
  }),
  "closedTickets lists closed tickets that closed before the time asked, each with its open sub-issues counted": optional("closedTickets", async ({ source }) => {
    const before = Date.now();
    const closed = await source.closedTickets(before);
    expect(Array.isArray(closed), "closedTickets() must resolve a list");
    for (const [index, ticket] of closed.entries()) {
      expect(isObject(ticket) && isString(ticket.key) && typeof ticket.closedAt === "number" && isCount(ticket.openChildren) && (ticket.canceled === undefined || typeof ticket.canceled === "boolean") && (ticket.openRelated === undefined || isCount(ticket.openRelated)), `closedTickets()[${index}] must be { key, closedAt, openChildren }, with canceled, when present, a boolean, and openRelated, when present, a whole number`);
      expect(ticket.closedAt < before, `closedTickets(${before})[${index}], ${ticket.key}, closed at ${ticket.closedAt}, which is not before the time asked`);
    }
  }),
  "archive of a closed ticket leaves it read by key and out of the closed list, and archiving it again is no error": needing({
    features: ["archive"], seed: "closed",
    reason: "the tracker has no archive, which is optional (contract 1.11), or the probe names no closed ticket",
    run: async ({ source, probe }) => {
      const closed = present(probe.closed, "the closed ticket named by the probe");
      await source.archive(closed);
      await source.archive(closed);
      const read = await source.read(closed);
      expectTicket(read, `read(${closed}) after archive`);
      if (typeof source.closedTickets === "function") {
        const listed = await source.closedTickets(Date.now() + 1);
        expect(listed.every(({ key }) => key !== closed), `closedTickets() must leave out ${closed} once it is archived`);
      }
      expect(await throws(() => source.archive(probe.missing)), `archive() must throw for ${probe.missing}, which the tracker has none of`);
    },
  }),
};
