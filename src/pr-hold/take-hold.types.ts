import type { HeldPr } from "./host-reads.types.ts";

/** A hold being taken: the pull request, the session taking it, the sessions it displaces, whether it is armed, and the condition it waits for. */
export type Take = { pr: HeldPr; session: string; holders: string[]; steal: boolean; until: string | null };

/** What is announced when a hold is taken: the pull request, the session, who it displaces, whether it was armed, and why it was taken. */
export type AnnounceHeld = { pr: HeldPr; session: string; displaces: string[]; wasArmed: boolean; reason: string };
