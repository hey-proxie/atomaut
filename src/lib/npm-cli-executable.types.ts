/** A program to spawn with no shell, and the arguments it receives: the argv `spawn` takes. */
export type CommandInvocation = { command: string; args: string[]; };

/** A directory from PATH, and the name of the executable looked for in it. */
export type ExecutableLookup = { dir: string; name: string; };
