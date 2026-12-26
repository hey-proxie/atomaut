import type { MemoryRepository } from "./worktree-git-memory.ts";
/** The steps the contract's cases arrange a repository with. */
export type Scene = Pick<MemoryRepository, "root" | "git" | "addTree" | "write" | "commit" | "intentToAdd" | "stage" | "mergeIntoMain" | "cherryPickIntoMain" | "forgetMain" | "deleteRef">;
/** How a contract case arranges its scene, and what facts it reads back. */
export type Arrangement<Facts> = (scene: Scene) => Facts;

/** One contract case's check, given its scene and the facts its arrangement read. */
export type CaseCheck<Facts> = (scene: Scene, facts: Facts) => void;
