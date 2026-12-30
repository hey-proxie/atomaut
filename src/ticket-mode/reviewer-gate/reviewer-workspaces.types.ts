/** Runs one herdr command asynchronously, given its arguments, and resolves to its output. */
export type AsyncHerdrRun = (arguments_: string[]) => Promise<string>;

/** The async herdr runner and the writer of each warning, for closing a reviewer's workspaces. */
export type AsyncTeardownDependencies = { run: AsyncHerdrRun; warn: (line: string) => void; };
