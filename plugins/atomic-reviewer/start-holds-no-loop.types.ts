/** What the scenario printed: the answers, what the ledger counted, and the heads the port recorded. */
export type Scenario = { answers: Record<string, unknown>; worst: { site: string; program: string; count: number }[]; heads: [string, string][] };

/** What a scenario run returns: what it printed, the calls the stub programs logged and the folder its reviews are in. */
export type ScenarioRun = { scenario: Scenario; calls: string[]; treesRoot: string };

/** The stub programs a reviewer start runs: the folder they are in, their call log and the mint script. */
export type StubPrograms = { bin: string; log: string; mint: string };
