// @ts-check

import type { TicketSource } from "../../ticket-source/source.ts";

/** The options a blocked run of the re-review tests is given. */
export type BlockedRunGiven = { described?: string; rounds?: number; tracker?: TicketSource; held?: boolean };
