import type { BrowserContext, Page } from "playwright-core";

import type { Size } from "../../../src/ticket-mode/ui-server/capture.types.ts";
import type { Options } from "./responsive-stand.types.ts";

/** A page of the responsive stand and the browser context it is open in. */
export type Opened = Readonly<{ page: Page; context: BrowserContext }>;

/** What to open: a path of the site at an address, in a frame of a size. */
export type Visit = Readonly<{ origin: string; route: string; size: Size }>;

/** What `openAt` takes beyond the visit: whether the screen takes touch, and what the page waits for before it is measured. */
export type OpenOptions = Options & Readonly<{ touch?: boolean; ready?: (page: Page) => Promise<unknown> }>;

/** A box the page draws, rounded to whole pixels. */
export type PixelBox = { x: number; y: number; width: number; height: number };

/** A function that makes a value, which a stand is made by at a given time. */
export type Maker<T> = () => T;

/** What the page is asked to check: the selector of its controls, and how far above and below a centre a tap must land. */
export type ControlsCheck = { target: string; reach: number };
