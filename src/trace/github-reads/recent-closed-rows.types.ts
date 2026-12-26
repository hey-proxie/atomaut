import type { conditionalReader } from "./conditional-github-reads.ts";

/** A row page to draw, and what it is drawn from; `null` is "unknown", which is always drawn again. */
export type WantedRow = { row: number; input: string | null };

/** The window of the closed rows wanted: how many of them, and the earliest closing time. */
export type RecentWindow = Readonly<{ count: number; since: number }>;

/** The inputs of reading one page of the closed-rows list. */
export type GatherInput = { repository: string; since: number; page: number; count: number; closed: any[]; readFresh: ReturnType<typeof conditionalReader>["readFresh"] };

/** The inputs of whether nothing unread can displace the newest closings. */
export type DisplaceInput = { closed: any[]; count: number; lastUpdated: string };
