/**
 * Types of `codex-reviewer.ts`: what the reviewer is asked, what it answers with, and the shape of a turn's line in its JSON output.
 */

/** What the reviewer is asked: its prompt, the tree it reads, and its model and effort. */
export type ReviewAsk = Readonly<{ cwd: string; prompt: string; model: string; effort: string }>;

/** The reviewer's last message, and the tokens it spent, or null when its output did not say. */
export type CountedReview = Readonly<{ text: string; tokens: number | null }>;

/** The reviewer's last message and what it printed. */
export type ReviewRun = { text: string; stdout: string };

/** One line of `codex exec --json`'s output as read: its event type, and its usage when it has one. */
export type CodexLine = { type?: unknown; usage?: { input_tokens?: unknown; output_tokens?: unknown } };

/** One completed turn's tokens: null when the turn does not say them. */
export type TurnTokens = { tokens: number | null };
