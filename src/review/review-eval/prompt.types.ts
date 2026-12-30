import type { WrittenPaths } from "./review-inputs.types.ts";

/** What the reviewer plugin's words are asked for: the pull request and the head, and the ticket's contract and Decisions. */
export type ReviewerWordsRequest = { number: number; head: string; doneWhen: string | null; decisions?: string; };

/** The inputs of the reviewer's prompt: the files it reads, and the skill it follows. */
export type PromptInputs = WrittenPaths & { skill: string; words?: string; };
