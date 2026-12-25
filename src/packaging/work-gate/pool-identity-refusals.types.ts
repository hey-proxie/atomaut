/** The answer a fake `gh` gives one invocation, from the arguments it was called with. */
export type GhReply = (commandArguments: string[]) => string;
