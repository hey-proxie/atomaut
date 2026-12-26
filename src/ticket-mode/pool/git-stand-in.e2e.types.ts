import type { Repository } from "./git-stand-in.test.support.types.ts";

/** One command to compare: its arguments, what the data says of the checkout beyond the built repository, and what has to be done to the real one first. */
export type Case = Readonly<{ ask: string; data?: Partial<Repository>; outside?: true; first?: (built: Built) => void }>;

/** The built repository: its bare origin, the clone on branch `ticket`, a folder that is neither, and the same as data. */
export type Built = Readonly<{ origin: string; clone: string; outside: string; data: Repository }>;

/** What a real git printed and exited with when it failed. */
export type FailedGit = Readonly<{ code: number; stdout: string }>;

/** The branch a change is pushed on, its text, and the arguments that check the branch out. */
export type BranchChange = Readonly<{ branch: string; text: string; make: string[] }>;
