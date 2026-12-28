import type { BrowserContext, Page } from "playwright-core";

import type { Asked } from "../instance-routes.types.ts";

/** A Publish board's page, the browser context it is open in, and the requests its stand-in recorded. */
export type Opened = Readonly<{ page: Page; context: BrowserContext; asked: Asked }>;
