import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Worktree } from "./stopped-board.test.support.types.ts";

export type HeldCase = Readonly<{ name: string; worktree: Worktree; words: string }>;

export type RefusedCase = Readonly<{ name: string; over: Partial<Entry> }>;
