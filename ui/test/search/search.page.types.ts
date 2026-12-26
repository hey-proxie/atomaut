import type { BrowserContext, Page } from "playwright-core";

/** A page of the board and the browser context it is open in. */
export type Opened = Readonly<{ page: Page; context: BrowserContext }>;

/** A page of the board at `width`, a touch screen when `touch`, with motion reduced when `reduced`; `holdSearch` leaves every search unanswered. */
export type Screen = Readonly<{ route?: string; width?: number; touch?: boolean; reduced?: boolean; holdSearch?: boolean }>;

/** A control the page draws: its name and its box. */
export type SizedControl = { name: string; width: number; height: number };

/** The width and height of a box. */
export type BoxSize = { width: number; height: number };
