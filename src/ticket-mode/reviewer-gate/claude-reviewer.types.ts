import type { realExecAsync } from "../../plugins/programs/real-seams.ts";
import type { SearchRoots } from "../wide-search/wide-search.types.ts";

/** The environment a Claude reviewer starts from, whose variables may move an engine's folder. */
export type ReviewerEnvironment = Readonly<Record<string, string | undefined>>;

/** The reviewer {@link claudeReviewerArguments} starts: its model, the tickets' state folder and the environment it starts from. */
export type ClaudeReviewerOptions = { model: string; hidden?: string; environment?: ReviewerEnvironment; guarded?: SearchRoots };

/** The review checkout and the tickets' state folder that {@link claudeReviewerEnvironment} gives a pane. */
export type ClaudeReviewerEnvironmentOptions = { checkout: string; hidden?: string };

/** What {@link prepareClaudeReviewer} runs through, each defaulting to the real one. */
export type PrepareSeams = Readonly<{ exec?: typeof realExecAsync; trust?: (directories: readonly string[]) => void }>;

/** A step that has Claude Code trust a checkout, and throws when it cannot. */
export type TrustWrite = () => void;
