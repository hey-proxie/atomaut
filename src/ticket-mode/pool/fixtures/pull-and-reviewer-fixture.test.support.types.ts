import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { ReviewerPort } from "../../reviewer-port/reviewer-port.ts";
import type { Clock } from "../index.types.ts";
import type { World } from "./run-setup-fixture.types.ts";

/** The options a run of the reviewer fixtures is approved with: its tickets, and what it is given. */
export type ApprovedRunGiven = { tickets?: Record<string, unknown>; transcript?: boolean; gh?: World; reviewerPort?: ReviewerPort; tracker?: TicketSource; now?: Clock };

/** The options a run of the reviewer fixtures is readied with: its tickets, and what it is given. */
export type ReadyRunGiven = { tickets?: Record<string, unknown>; reviewerPort?: ReviewerPort; now?: Clock };
