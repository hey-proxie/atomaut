import type { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import type { TitlesGit } from "../../test-titles/test-titles-cli-program.ts";

/** Each file's new text, by path; `null` deletes one. */
export type Files = Record<string, string | null>;

/** A repository in memory, its folder, and what answers for git over it. */
export type TitlesRepository = { dir: string; history: MemoryRepository; git: TitlesGit; commit: (files: Files) => void };
