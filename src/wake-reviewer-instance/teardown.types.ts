/** One ledger line of an ending: the session, its pull request, the state read, and what became of its workspace and checkout. */
export type TeardownRecord = { session: string; pr: number; state: string; workspace: string; checkout: string };

/** The setup of a teardown test: the dependencies to replace, and the herdr workspaces that are live, by label and agent status. */
export type TeardownSetup = Record<string, unknown> & { live?: Record<string, string> };
