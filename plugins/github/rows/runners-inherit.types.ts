/** The variables to put back after a test: the `PATH` as it was, and the `A11Y_PR_OPEN` value it had before the test set it. */
export type RestoreEnvironmentOptions = { PATH: string | undefined; before: string | undefined };
