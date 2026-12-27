/** Runs one `gh` call with these arguments and returns its standard output. */
export type GhRun = (commandArguments: string[]) => string;

/** Runs one `gh` call with these arguments, aimed at `repository` when one is named, and returns its standard output. */
export type GhRunInRepository = (commandArguments: string[], repository?: string) => string;

/** Writes one line of a gate's log. */
export type LineSink = (line: string) => void;

/** One agent session as herdr lists it: its label and its status. */
export type AgentListing = { label: string; status: string; };
