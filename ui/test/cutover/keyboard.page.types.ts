import type { BrowserContext } from "playwright-core";

/** Adds the stand-ins a page reads beside the instance to the browser context. */
export type RouteSetup = (context: BrowserContext) => Promise<unknown>;

/** Checks whether the focus is back on the control that opened a dialog. */
export type OpenerCheck = () => Promise<boolean>;
