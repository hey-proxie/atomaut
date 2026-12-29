/** The call an operation makes through the request's `run`, given the request, and the names it runs under. */
export type AskingCall = (request: AskedRequest) => string[];

/** A request that runs a command through its `run`: the work gate's readers call through it. */
export type RunRequest = { run: (commandArguments: string[]) => string };

/** What the calls a wave names read of the request they are made for. */
export type AskedRequest = RunRequest & { repo: string; workflow: string; eventFilter: string | null };

/** The row operation a wave wraps: it is called with a request that runs commands, and answers anything. */
export type RunRequestOperation = (request: AskedRequest) => unknown;
