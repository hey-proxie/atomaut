/** The variables a process runs with, as Playwright reads them: a name maps to its value, or to nothing when it is unset. */
export type Environment = Readonly<Record<string, string | undefined>>;

/** The machine Playwright runs on: its `home`, its `platform`, and `playwrightCore`, the real path of the `playwright-core` package root that runs. */
export type PlaywrightMachine = Readonly<{ home: string; platform: NodeJS.Platform; playwrightCore: string }>;
