/** Runs one herdr command synchronously, given its arguments, and returns its output. */
export type HerdrRun = (arguments_: string[]) => string;

/** Runs one herdr command asynchronously, given its arguments, and resolves to its output. */
export type AsyncHerdrRun = (arguments_: string[]) => Promise<string>;

/** The herdr runner and the writer of each warning, for closing a reviewer's workspaces. */
export type TeardownDependencies = { run: HerdrRun; warn: (line: string) => void; };

/** The async herdr runner and the writer of each warning, for closing a reviewer's workspaces. */
export type AsyncTeardownDependencies = { run: AsyncHerdrRun; warn: (line: string) => void; };
