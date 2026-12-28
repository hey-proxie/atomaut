import type { HoldEvent } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
/** A person's hold: who made it (null when the code host does not name them), how, and when. */
export type PersonHold = Readonly<{ by: string | null; how: "draft" | "dequeue"; at: string }>;

/** What a person's hold is read from: the timeline events, the head commit, and the logins that are the pull request's own. */
export type PersonHoldInput = { events: readonly HoldEvent[]; head: string; own: readonly string[] };
