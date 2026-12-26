/** One commit of the fixture's release repository: the release it is, the ref that names it and its mark in the stream. */
export type ReleaseCommit = { tag: string; ref: string; mark: number };

/** What the installer runs on a terminal with: the home, the path, the repository and any extra variables. */
export type TerminalInstallInput = { home: string; path: string; repo: string; extra?: Record<string, string> };

/** The options of the fixture: whether herdr is set up. */
export type FixtureOptions = { herdr?: boolean };

/** A stand-in program: its folder, its name, and whether it fails. */
export type StubInput = { root: string; folder: string; name: "npm" | "corepack"; fails?: boolean };

/** What the installer runs with: the home, the path, the repository, its arguments and any extra variables. */
export type InstallInput = { home: string; path: string; repo: string; args?: string[]; extra?: Record<string, string> };
