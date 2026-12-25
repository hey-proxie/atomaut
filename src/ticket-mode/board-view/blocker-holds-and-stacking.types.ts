import type { ViewEntry } from "./view-types-and-filters.ts";

/** The options of the queued run the blocker tests build: its own fields over the queued run, and the ticket it waits on. */
export type BehindOptions = Readonly<{ fields?: Partial<ViewEntry>; blocker?: object }>;
