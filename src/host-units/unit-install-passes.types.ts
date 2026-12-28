import type { rmSync } from "node:fs";

import type { UnitsInstallDependencies, UpkeepStep } from "./unit-install-types.types.ts";

/** The options of the unattended install: the steps it runs, and where a failed step is said. */
export type InstallStepsOptions = { steps?: readonly UpkeepStep[]; err?: (line: string) => void; };

/** The seams the restart of a stale long-running service is given from a pass: the units' seams, with the installed directory and the manager's command. */
export type RestartPassSeams = UnitsInstallDependencies & { installedDir: string; systemctl: (commandArguments: string[]) => string; };

/** The options of an install that starts with the `node`: the units' seams, and where a failed link is said. */
export type InstallWithNodeOptions = UnitsInstallDependencies & { err?: (line: string) => void };

/** What an install that starts with the `node` returns: the units it installed, and the lines of the steps that failed. */
export type InstallWithNodeResult = { units: string[]; failed: string[] };

/** Where the units compared and removed are: the directories, and the seams the removal is made with. */
export type OrphanPlace = { shippedDir: string; installedDir: string; systemctl: (commandArguments: string[]) => string; rm: typeof rmSync; out: (line: string) => void; };
