import type { Git } from "../worktree-ready/index.types.ts";
import type { MemoryCheckout } from "./checkout-git-memory.types.ts";
import type { ProjectCheckout } from "./projects.types.ts";

/** One project checkout's alert: the project's id and the sentence. */
export type CheckoutAlert = Readonly<{ id: string; sentence: string }>;

/** What the reading needs: the host file, git, and the seams (this machine's when absent): the clock and the projects. */
export type ReadingDependencies = Readonly<{ hostPath: string; git: Git; now?: () => number; projects?: () => readonly ProjectCheckout[] }>;

/** What one project's sentence is read from: the project, how the board names it in a sentence, and git and the clock. */
export type SentenceSubject = Readonly<{ project: ProjectCheckout; named: string; git: Git; now: () => number }>;

/** A checkout one commit behind origin, as the reading tests hold it: its folder, its state (which a test may change), and the time (ms) that commit was made. */
export type BehindCheckout = { checkout: string; state: MemoryCheckout; at: number };

/** A detached checkout a reading test made, with its folder and its state (which a test may change). */
export type LackingCheckout = { checkout: string; state: MemoryCheckout };
