/** `git` in `folder` with `commandArguments`; answers its stdout, and rejects with what it said. */
export type Git = (folder: string, commandArguments: readonly string[]) => Promise<string>;

/** What a command's key reads of where it runs. */
export type CheckoutReads = Readonly<{ cwd: () => string; git: Git }>;

/** The repository a folder is in, the folder inside it, and the checkout's root, which is null outside git. */
export type Checkout = Readonly<{ repository: string; folder: string; root: string | null }>;
