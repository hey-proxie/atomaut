import type { BrowserContext, Page } from "playwright-core";

/** A page of the built site and the browser context it is open in. */
export type PageInContext = Readonly<{ page: Page; context: BrowserContext }>;
