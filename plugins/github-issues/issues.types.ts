import type { PullState } from "../../src/plugins/contracts/tracker-records.types.ts";

/** A comment on an issue, as GitHub answers it. */
export type CommentJson = Readonly<{ id: number; body: string | null; created_at: string; user: { login: string; type?: string } | null }>;

/** One event of an issue's timeline, as far as a cross-reference from a pull request goes. */
export type TimelineEvent = Readonly<{ event: string; source?: { issue?: { html_url: string; title: string; state: string; pull_request?: { merged_at: string | null } } } }>;

/** The name and text of a comment's attachment. */
export type AttachmentText = { name: string; text: string };

/** The children and uploads a read adds to a ticket, when it read them. */
export type TicketExtras = Readonly<{ children?: readonly string[]; uploads?: readonly string[] }>;

/** The pull requests an issue's cross-references name, by key, and their titles. */
export type LinkedPulls = { pulls: Record<string, PullState>; titles: Record<string, string> };

/** Reads the issue number a key names, or null when the key names none. */
export type NumberOfKey = (key: string) => number | null;
