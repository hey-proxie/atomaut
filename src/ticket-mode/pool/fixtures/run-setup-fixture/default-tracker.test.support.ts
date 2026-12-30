/** The tracker a pool is built over by default, and a ticket of it. */

import type { TicketSource } from "../../../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../../../plugins/contracts/tracker-records.types.ts";
import { createFakeTracker } from "../../../../plugins/fakes/tracker.ts";

export const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
/**
 * The tracker a pool is built over by default: the tracker contract's in-memory fake (A11-159), holding no ticket, with the operations the contract requires and its keywords. The fake's
 * optional reads (`blockers`, `projectSummaries`) are left out: with them a start goes on in the background after a test has ended and writes into the state folder the test removed, and
 * the tests that exercise those reads name them (`{ ...source, blockers }`).
 */
export const fake = createFakeTracker();
export const source: TicketSource = { assigned: fake.assigned, read: fake.read, download: fake.download, keywords: fake.keywords };
