import type { BrowserContext, Page } from "playwright-core";

import type { serveInstance } from "./instance-routes.ts";
import type { Serving } from "./instance-routes.types.ts";

/** A page of the Tickets board, the calls its instance was asked, and its context. */
export type PageAskedInstance = Readonly<{ page: Page; asked: Awaited<ReturnType<typeof serveInstance>>; context: BrowserContext }>;

/** One state of the four boards: its serving, how it is made ready, and the tickets ticked in it. */
export type State = Readonly<{ name: string; serving: Serving; ready: (page: Page) => Promise<void>; ticked?: readonly string[] }>;
