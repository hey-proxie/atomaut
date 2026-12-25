import type { HandOffCase, HandOffRead } from "./index.types.ts";
/** The ticket the board files for a hand-off: its fields, and the Decisions entry's text (recorded under the name `the board`). */
export type HandOffTicket = Readonly<{ title: string; description: string; decision: string }>;

export /** What a ticket's text is made of: the pull request as read, the case, and the names of its branch and of the branch it merges into. */
type Facts = Readonly<{ read: HandOffRead; found: HandOffCase; branch: string; base: string }>;
