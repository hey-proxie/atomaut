/** The call an operation makes through the request's `run`, given the request, and the names it runs under. */
export type AskingCall = (request: any) => string[];

/** A request that runs a command through its `run`: the work gate's readers call through it. */
export type RunRequest = { run: (commandArguments: string[]) => string };

/** The row operation a wave wraps: it is called with a request that runs commands, and answers anything. */
export type RunRequestOperation = (request: RunRequest) => unknown;
