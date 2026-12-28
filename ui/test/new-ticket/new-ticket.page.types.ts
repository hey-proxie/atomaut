import type { BrowserContext, Page } from "playwright-core";

import type { Asked } from "../instance-routes.types.ts";
import type { Run, Writing } from "./new-ticket-stand.types.ts";

export type Opened = Readonly<{ page: Page; asked: Asked; context: BrowserContext; view: { runs: Run[] } }>;

/** What a board draws: the page it is on, and what the page does after it has opened to reach the state. */
export type Board = Readonly<{ name: string; file: string; writing?: Writing; hold?: boolean; drive: (page: Page) => Promise<void> }>;

/** The settings a page of the new-ticket tests opens with: what the writer answers, the viewport's width, and whether a post to `/api/writer` is left unanswered. */
export type OpenOptions = Readonly<{ writing?: Writing; width?: number; hold?: boolean }>;
