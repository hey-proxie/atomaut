import type { Wait } from "./index.types.ts";

/** What one declared item says about its subject: the subject's key, its value, its `until` and where it sits. */
export type ItemRead = Readonly<{ subject: string; value: string; until: unknown; at: string }>;

/** Turns one item of a wait's list into a wait, or into the words that say why it cannot be one. */
export type WaitParser = (read: ItemRead) => Wait | string;
