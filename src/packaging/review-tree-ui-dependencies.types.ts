/** A pnpm call made in a folder of the review tree: the folder it runs in, and its arguments. */
export interface PnpmStep { cwd: string; args: string[] }

/** Undoes one thing a test set up. */
export type Cleanup = () => void;
