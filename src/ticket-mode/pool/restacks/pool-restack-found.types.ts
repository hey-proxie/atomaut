// @ts-check

import type { Entry, Queue } from "../../queue/queue-entries-and-outcomes.ts";

/** What a test's world of a found restack is built with: the next member's fields and base, the bottom member's state, its run log, and its entries. */
export type RestackWorld = Readonly<{ next?: Record<string, unknown>; nextBase?: string; flowUnread?: true; bottom?: "open" | "merged"; runLog?: Queue["runLog"]; entries?: (bottom: Entry, next: Entry) => Entry[] }>;
