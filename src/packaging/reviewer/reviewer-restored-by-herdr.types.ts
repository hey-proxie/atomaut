/** The live workspaces of a test, each label mapped to its agent status. */
export type LiveStatuses = Record<string, string>;

/** One teardown pass over a restored reviewer: its directory, its wake ledger and every line it said. */
export type TearDownRun = { directory: string; ledger: string; said: string[] };

/** A pane that a test keeps stuck at a prompt, with the directory and ledger its pass writes to. */
export type PaneStall = { directory: string; ledger: string; log: string[]; stuck: FakeHerdr };

/** One workspace herdr lists in a test: its id, label, agent status and the screen its pane shows, or the error a read throws. */
export type HerdrWorkspace = { id: string; label: string; status: string; screen: string | Error };

/** The stand-in `herdr`: the `run` that answers each call, and the panes it was asked to read. */
export type FakeHerdr = { run: (commandArguments: string[]) => string; reads: string[] };

/** The answer a stand-in gives for one program, from the words it was called with. */
export type SaidAnswer = (said: string) => string;
