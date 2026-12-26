import type { Seat } from "./port-context.types.ts";

/** What a repost posts through the door: the reviewer's seat, the pull request's url, the verdict word, the verdict file and the checkout the door runs in. */
export type DoorPost = { seat: Seat; pr: string; word: string; file: string; tree: string };

/** What the verdict door threw when it failed: its stderr, and its exit status, null when a signal ended it or it never started. */
export type DoorFailure = { stderr?: unknown; status: number | null };
