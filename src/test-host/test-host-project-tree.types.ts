/** Runs `git` with `commandArguments` in `cwd` and returns what it printed; it throws where git fails. */
export type Git = (cwd: string, commandArguments: readonly string[]) => string;

/** A checkout's path as the link test names it. */
export type CheckoutTarget = (checkout: string) => string;
