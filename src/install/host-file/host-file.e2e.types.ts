/** Runs `atomaut` with the arguments on a home, and returns what it prints. */
export type RunAtomaut = (home: string, arguments_: string[]) => string;

/** Whether a home also holds an earlier `host.json`, beside the one the unit names. */
export type LeftoverChoice = { leftover: boolean };

/** The settings a test host file declares: its own state folder, and the board port. */
export type TestHostSettings = { stateDir: string; port: number };

/** A home and the launcher file under it that a test runs. */
export type LauncherSite = { home: string; path: string };
