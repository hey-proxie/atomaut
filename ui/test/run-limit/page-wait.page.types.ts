import type { Page } from "playwright-core";

/** Opens the page a wait is made in. */
export type OpenPage = () => Promise<Page>;

/** The options of a page wait: how long it may take, in milliseconds. */
export type WaitOptions = { timeout: number };
