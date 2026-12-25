/** One command a test's stub runner was asked to run: its arguments, and the options it was given. */
export type RunnerCall = { args: readonly string[]; options: { timeoutMs?: number; withoutEnv?: readonly string[] } };
