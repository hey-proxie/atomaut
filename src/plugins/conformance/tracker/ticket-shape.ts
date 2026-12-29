// @ts-check
/** What a ticket the tracker answers must look like, as the board reads it. */

import type { Ticket } from "../../contracts/tracker-records.types.ts";
import { expect, isObject, isString } from "../suite.ts";

const TICKET_STRINGS = ["key", "title", "description", "url", "branch", "status", "team"] as const;

/**
 * A ticket the tracker lists as not started, as the board reads it, at its place `index` in the list.
 * @param ticket the ticket the tracker listed
 * @param index its place in the list
 */
export function expectLabelledTicket(ticket: Ticket, index: number): void {
  expectTicket(ticket, `labelled()[${index}]`);
  expect(ticket.statusType === undefined || ["backlog", "unstarted"].includes(ticket.statusType), `labelled()[${index}] must not have started or finished, not be ${ticket.statusType}`);
  expect(ticket.createdAt === undefined || (isString(ticket.createdAt) && !Number.isNaN(Date.parse(ticket.createdAt))), `labelled()[${index}].createdAt must be an ISO time when it is given`);
}

/**
 * A ticket as the board reads it: its text fields, its order and priority as numbers, and its parent as a key or null.
 * @param value the answer to check
 * @param where the place the answer came from, for the message
 */
export function expectTicket(value: unknown, where: string): asserts value is Ticket {
  expect(isObject(value), `${where} is not a ticket object`);
  for (const field of TICKET_STRINGS) expect(isString(value[field]), `${where}.${field} must be text`);
  expect(typeof value.statusOrder === "number", `${where}.statusOrder must be a number`);
  expect(typeof value.priority === "number", `${where}.priority must be a number`);
  expect(value.parent === null || isString(value.parent), `${where}.parent must be a ticket key or null`);
}
