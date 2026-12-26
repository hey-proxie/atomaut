/** The sessions file the family test reads: its live seats, a spare seat carrying its family. */
export type SessionsFile = { live: { family?: unknown }[] };
/** What a fake code-host call asks for: a label name, and the labels it sets on a row. */
export type RowsRequest = { name?: string; labels?: readonly string[] };
/** A herdr run function: it takes the command arguments and returns the answer. */
export type HerdrRun = (arguments_: string[]) => string;
/** Runs one delivery against the herdr run function it is given. */
export type DeliverTo = (run: HerdrRun) => unknown;
/** A function that puts back what a test replaced. */
export type Restore = () => void;
/** A host method that a fake code host wraps, called with whatever arguments it was given. */
export type HostMember = (...given: unknown[]) => unknown;
