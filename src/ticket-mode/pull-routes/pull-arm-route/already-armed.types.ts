import type { PullRef } from "../index.types.ts";
import type { AlreadyArmed, HandHeld } from "../pull-arm-route.types.ts";

/** The pull request found already done, with what its arm had: the ticket's key, the pull request, why it is done, its hand hold, and its head. */
export type AlreadyFound = Readonly<{ key: string; pull: PullRef; already: AlreadyArmed["already"]; byHand: HandHeld | null; head: string }>;
