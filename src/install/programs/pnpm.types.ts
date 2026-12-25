/** What the choice reads from the machine: `node`, the directories `PATH` names, and whether a file is there. A test passes its own. */
export interface PnpmSearch { node: string; path: string; exists: (path: string) => boolean }

import type { PnpmRunner } from "./pnpm.ts";

/** The command that runs the pinned pnpm, its arguments, and the runner that was chosen. */
export type PinnedPnpm = { command: string; args: string[]; via: PnpmRunner };
