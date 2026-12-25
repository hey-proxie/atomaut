import { type PaneInput, type PaneTyped } from "./pool-pane-input.types.ts";

/** Types a key or text into a pane, as the pool does. */
export type PaneType = (key: string, input: PaneInput) => Promise<PaneTyped>;

/** The body of a request to type into a pane. */
export type Body = Readonly<Record<string, unknown>>;

/** A parsed request body to type into a pane. */
export type Parsed = Readonly<{ input: PaneInput }> | Readonly<{ error: string }>;

/** Acts while a settling run waits, when it has an act. */
export type WhileSettling = { act?: () => Promise<void> };

/** An answer that may carry an error. */
export type AnswerWithError = { error?: string };

/** A text or choice line of a pane request, as it is typed. */
export type LineText = { line: string };

/** The error body of an answer. */
export type ErrorBody = { error: string };
