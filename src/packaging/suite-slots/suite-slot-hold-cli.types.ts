/** A check that a wait repeats until it holds, which may need to await. */
export type PollCondition = () => boolean | Promise<boolean>;
