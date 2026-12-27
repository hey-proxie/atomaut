import type { Late } from "./answered-question.types.ts";

/** The pull requests the watch recorded at their heads, by URL: the head, whether it is approved, and the review it holds there. */
export type RecordedPulls = Record<string, { head: string; approved: boolean; review?: "approved" | "none" | "changes-requested" }>;

/** A verdict a note quotes: where it is, what it says, and why it is back when it was answered. */
export type NotedVerdict = Readonly<{ url: string; head: string; body: string; late?: Late }>;
