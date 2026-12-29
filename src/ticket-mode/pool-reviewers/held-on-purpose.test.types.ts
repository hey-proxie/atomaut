/** Where `held-on-purpose.test.ts` holds a pull request: the run's folder, the board's state directory and the pull request's address. */
export type HeldAt = Readonly<{ directory: string; stateDir: string; url: string }>;
