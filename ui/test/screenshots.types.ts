import type { BrowserContext } from "playwright-core";

import type { Size } from "../../src/ticket-mode/ui-server/capture.types.ts";

/** What a page measured at a width: the document's `scrollWidth` and the viewport's `clientWidth`. */
export type Fit = Readonly<{ route: string; width: number; scrollWidth: number; clientWidth: number }>;

/** A route of the site at an address: `url` is what is opened, `route` is how it is named in a file and in a failure. */
export type Page = Readonly<{ route: string; url: string }>;

/** Set up before the page is opened: the requests a page makes are answered here, for a page that reads an instance. */
export type Prepare = (context: BrowserContext) => Promise<void>;

/** Where a capture's page is: the running site's address, the route, and what runs before the page opens. */
export type Target = Readonly<{ origin: string; route: string; prepare?: Prepare }>;

/** The screen a capture is taken at, and the folder its PNG is written into. */
export type ScreenTarget = Readonly<{ screen: Size; outDirectory: string }>;

/** The screen a page is opened at, and what runs on its new context before it opens. */
export type LookOptions = Readonly<{ screen: Size; prepare?: Prepare }>;

/** What a page was measured as, and the full-page PNG taken of it. */
export type LookResult = Readonly<{ fit: Fit; png: Buffer }>;
