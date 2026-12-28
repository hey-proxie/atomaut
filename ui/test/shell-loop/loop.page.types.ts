import type { BrowserContext, Page } from "playwright-core";

import type { LoopReading } from "../../../src/ticket-mode/instance-health/loop-delay.types.ts";

/** A loop the Tickets board is drawn with: the board's reading, the line it shows, whether it warns, and its title. */
export type Loop = Readonly<{ name: string; board: LoopReading | null; text: string | null; warn: boolean; title: string | null }>;

/** A Tickets page open with a loop reading, its context, and a count of the health reads it has made. */
export type OpenedLoop = Readonly<{ page: Page; context: BrowserContext; healthReads: () => number }>;

/** The count of the health reads a page has made so far. */
export type HealthReads = () => number;
