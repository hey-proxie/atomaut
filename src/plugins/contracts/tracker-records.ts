import type { Keywords } from "./tracker-records.types.ts";

/** What the tracker's integration completes a ticket by (A11-178): close, fix, resolve, complete and implement, each with its -s, -d or -ed, and -ing forms. */
const CLOSING_WORDS: readonly string[] = Object.freeze([
  "close", "closes", "closed", "closing", "fix", "fixes", "fixed", "fixing", "resolve", "resolves", "resolved", "resolving",
  "complete", "completes", "completed", "completing", "implement", "implements", "implemented", "implementing",
]);

/** The words a tracker reads in a pull request's body when it declares none: `Closes` completes the ticket on merge and `Refs` only links it, and the closing words are Linear's documented set. */
export const DEFAULT_KEYWORDS: Keywords = Object.freeze({ closing: "Closes", nonClosing: "Refs", closingWords: CLOSING_WORDS });

/** The priorities a ticket writer's form may name, most urgent first. */
export const PRIORITIES = ["urgent", "high", "medium", "low", "none"] as const;

/** The priority a ticket can have. */
export type Priority = (typeof PRIORITIES)[number];

/** How `link` relates two tickets (contract 1.10): `blocks` (the first blocks the second), `related`, or `duplicate` (the first is a duplicate of the second). */
export const LINK_KINDS = ["blocks", "related", "duplicate"] as const;

/** How a link relates two tickets. */
export type LinkKind = (typeof LINK_KINDS)[number];

