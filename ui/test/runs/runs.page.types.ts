import type { BrowserContext, Page } from "playwright-core";

import type { serveInstance } from "../instance-routes.ts";
import type { Serving } from "../instance-routes.types.ts";

/** A Runs page opened in a new context: the page, the requests its instance answered, and the context it is open in. */
export type OpenedRuns = { page: Page; asked: Awaited<ReturnType<typeof serveInstance>>; context: BrowserContext };

/** One state of the Runs board the captures draw: how its instance is served, what it waits for, and what is done before the capture. */
export type BoardCase = Readonly<{ name: string; serving: () => Serving; ready: (page: Page) => Promise<void>; drive?: (page: Page) => Promise<void> }>;
