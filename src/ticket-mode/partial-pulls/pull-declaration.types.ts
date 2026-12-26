// @ts-check
/** A test's `Closes` or `Partial` body for a finished run: the pull requests it links, the words of its partial line, and who completed the ticket. */
export type Finished = Readonly<{ urls?: readonly string[]; partial?: string; by?: "integration" | "person" }>;

/** An action a test awaits. */
export type AsyncAction = () => Promise<void>;

/** Puts back what an action replaced. */
export type Restore = () => void;
