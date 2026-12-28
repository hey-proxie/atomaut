import type { BrowserContext, Page } from "playwright-core";

import type { Run } from "../new-ticket/new-ticket-stand.types.ts";

/** The page, and `replaceRun`, which puts `run` in place of the writer's run of the same id, for the next read to list. */
export type Opened = Readonly<{ page: Page; context: BrowserContext; replaceRun: (run: Run) => void }>;

/** One board of the panel check: its name, its file, the runs it lists, and how it is driven. */
export type Board = Readonly<{ name: string; file: string; runs: readonly Run[]; drive: (page: Page, replaceRun: Opened["replaceRun"]) => Promise<void> }>;

/** The body of a request that names runs by their ids. */
export type IdsBody = Readonly<{ ids: string[] }>;
