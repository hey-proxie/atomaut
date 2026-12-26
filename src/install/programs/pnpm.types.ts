/** What the choice reads from the machine: `node`, the directories `PATH` names, and whether a file is there. A test passes its own. */
export interface PnpmSearch { node: string; path: string; exists: (path: string) => boolean }

/** The three ways to reach the pinned pnpm, in the order they are tried. */
export type PnpmRunner = "corepack beside node" | "corepack on PATH" | "npm exec";

/** The command that runs the pinned pnpm, its arguments, and the runner that was chosen. */
export type PinnedPnpm = { command: string; args: string[]; via: PnpmRunner };
