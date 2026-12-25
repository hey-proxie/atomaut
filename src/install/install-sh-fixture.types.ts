/** What a release is pushed from: the repository, the tag and the manifest it carries. */
export type PushReleaseInput = { root: string; repo: string; tag: string; manifest: Record<string, unknown> };

/** What a release is committed from: the working folder, the tag, the manifest and the binary. */
export type CommitReleaseInput = { work: string; tag: string; manifest: Record<string, unknown>; bin: string };

/** What the installer runs on a terminal with: the home, the path, the repository and any extra variables. */
export type TerminalInstallInput = { home: string; path: string; repo: string; extra?: Record<string, string> };

/** The options of the fixture: whether herdr is set up. */
export type FixtureOptions = { herdr?: boolean };

/** A stand-in program: its folder, its name, and whether it fails. */
export type StubInput = { root: string; folder: string; name: "npm" | "corepack"; fails?: boolean };

/** What the installer runs with: the home, the path, the repository, its arguments and any extra variables. */
export type InstallInput = { home: string; path: string; repo: string; args?: string[]; extra?: Record<string, string> };
