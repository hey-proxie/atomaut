import type { Page } from "playwright-core";

import type { detailStand } from "./run-detail-stand.ts";

/** A way herdr does not open when Talk to it is pressed: the stand that makes it, what the page's banner then says, and whether the browser refuses every new tab. */
export type HerdrCase = Readonly<{ name: string; stand: () => ReturnType<typeof detailStand>; says: string; blocksTabs?: boolean }>;

/** What a board waits for before its capture: a check that is given the page. */
export type BoardReadyCheck = (page: Page) => Promise<unknown>;

/** The route a page fails as, and the name its capture is written under. */
export type CaptureTarget = Readonly<{ route: string; name: string }>;

/** The title a run's ticket carries. */
export type TicketTitle = { title: string };
