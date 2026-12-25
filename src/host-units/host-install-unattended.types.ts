/** The fixture of a pending install: whether the tool is installed. */
export type PendingFixtureOptions = { installedTool: boolean };

/** A child process a test started, as far as the test stops it. */
export type ChildHandle = { kill: () => boolean };

/** The staged fixture a receiver test is built on: its root, the calls made, the upkeep, the installed directory and what was said. */
export type ReceiverFixture = { root: string; calls: string[][]; upkeep: (over?: Record<string, unknown>) => unknown; installedDir: string; said: string[] };
