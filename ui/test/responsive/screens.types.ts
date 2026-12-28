import type { Page } from "playwright-core";

import type { Size } from "../../../src/ticket-mode/ui-server/capture.types.ts";

/**
 * A screen the checks capture: the page, what is done on it before the capture, what it has drawn once it is ready, and where its taps are checked: a screen with a dialog open checks the dialog's,
 * as the page's controls lie under its overlay.
 */
export type Screen = Readonly<{ name: string; route: string; ready: (page: Page) => Promise<unknown>; act?: (page: Page) => Promise<unknown>; taps?: string }>;

/** The options of `openScreen`: the name of a screen in `SCREENS`, and the frame to open it in. */
export type OpenScreenOptions = { name: string; size?: Size };

/** The options of `openScreenOf`: the screen to open, and the frame to open it in. */
export type OpenScreenOfOptions = { screen: Screen; size?: Size };
