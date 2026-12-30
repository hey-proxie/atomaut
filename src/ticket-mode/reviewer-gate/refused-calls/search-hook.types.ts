/**
 * Types of the reviewers' wide-search hook: `search-hook.ts` and `search-hook-start.ts`.
 *
 * @module
 */
import type { ReviewAsk } from "../../../run-eval/codex-reviewer.types.ts";
import type { SearchRoots } from "../../wide-search/wide-search.types.ts";

/** The `hooks` of a Claude settings value that runs one command before the tools it matches. */
export type ClaudeHooks = { PreToolUse: { matcher: string; hooks: { type: "command"; command: string; args: string[]; timeout: number }[] }[] };

/** The fields of a PreToolUse payload the hook reads. Both engines write these names. */
export type HookPayload = { tool_name?: unknown; tool_input?: Record<string, unknown>; cwd?: string };

/** How the hook ends: its exit code, and what it writes to standard error. */
export type HookAnswer = { code: 0 | 2; error: string };

/** What gives a reviewer its hook: the guarded folders for Claude Code, or the flags for Codex. */
export type ReviewerSearchHook = Readonly<{ claude?: SearchRoots; codex?: readonly string[] }>;

/** What a start asks for its reviewer's hook: its engine, its checkout and its session. */
export type SearchHookAsk = Readonly<{ engine: "claude" | "codex"; checkout: string; session: string }>;

/** Gives one start its hook. */
export type SearchHookFor = (ask: SearchHookAsk) => Promise<ReviewerSearchHook>;

/** One hook as `codex app-server`'s `hooks/list` reports it, with the fields read. */
export type ListedHook = { key?: unknown; command?: unknown; source?: unknown; currentHash?: unknown };

/** The reply of `hooks/list`, with the fields read. */
export type HooksListReply = { id?: unknown; error?: unknown; result?: { data?: { hooks?: ListedHook[] }[] } };

/** What reading Codex's trust runs through, each defaulting to the real one. */
export type CodexTrustSeams = Readonly<{
  version?: () => Promise<string>;
  list?: (config: string) => Promise<readonly ListedHook[]>;
  answerMs?: number;
}>;

/** What the board's hook source runs through, each defaulting to the real one. */
export type SearchHookSeams = Readonly<{
  roots?: () => SearchRoots;
  arguments?: (roots: SearchRoots) => Promise<readonly string[]>;
  log?: (line: string) => void;
}>;

/** What the local review runs through, each defaulting to the real one. */
export type LocalReviewSeams = Readonly<{
  review?: (ask: ReviewAsk, options: readonly string[]) => Promise<string>;
  arguments?: (roots: SearchRoots) => Promise<readonly string[]>;
  log?: (line: string) => void;
}>;

/** Makes a value that may fail to be made. */
export type Making<T> = () => Promise<T>;

/** Says what went wrong. */
export type Saying = (error: unknown) => void;

/** Sends `codex app-server` one message. */
export type Send = (message: object) => void;

/** Something to run, whose answer is not read. */
export type Run = () => Promise<unknown>;
