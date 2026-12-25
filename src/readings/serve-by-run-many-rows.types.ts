import type { ServeByRunDependencies } from "./serve-by-run.types.ts";
import type { TicketItem } from "../ticket-port/port.types.ts";

/** What a serve test's dependencies are overridden with: named items, and the tickets by number. */
export type ServeOverrides = { named?: ServeByRunDependencies["namedItems"]; items?: Map<number, TicketItem> };

/** A decision the fake tracker was asked to post, by the item it went on. */
export type PostedDecision = { id: number; decision: unknown };

/** A change the fake tracker was asked to make, by the item it went on. */
export type PostedChange = { id: number; change: unknown };
