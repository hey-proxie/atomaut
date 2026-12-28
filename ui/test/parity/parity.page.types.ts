import type { BrowserContext, Page } from "playwright-core";

import type { serveInstance } from "../instance-routes.ts";

export type Open = Readonly<{ page: Page; context: BrowserContext }>;

/** One state: where the page opens, the instance it opens against, the Settings or Plugins answers it also needs (`routes`), what says it is drawn, and what drives it there. */
export type Scene = Readonly<{
  name: string; path: string; stand: () => Parameters<typeof serveInstance>[1]; routes?: (context: BrowserContext) => Promise<unknown>; ready: (page: Page) => Promise<void>; drive?: (page: Page) => Promise<void>;
}>;
