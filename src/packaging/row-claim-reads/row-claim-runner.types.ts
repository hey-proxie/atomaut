/** One `gh` call a claim made, as the recorder saw it: its arguments and the options it ran with. */
export type ClaimGhCall = { args: readonly string[]; options: { timeoutMs?: number; withoutEnv?: readonly string[] } };
