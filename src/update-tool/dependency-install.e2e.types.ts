import type { GitRun } from "./dependency-install.types.ts";

/** The host a test installs into: the tool's checkout, and git run in it. */
export type InstallHost = Readonly<{ tool: string; git: GitRun }>;

/** The body of a test that runs on a host of its own. */
export type HostBody = (host: InstallHost) => void;

/** Stands in for pnpm: it is given the fresh tree the install runs in. */
export type TreeInstall = (tree: string) => void;
