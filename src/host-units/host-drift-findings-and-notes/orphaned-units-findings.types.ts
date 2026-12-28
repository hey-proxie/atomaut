import type { readdirSync } from "node:fs";

import type { ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";
import type { GitRunner } from "./orphan-origin-git.types.ts";

/** The options of `orphanedUnits`: the shipped and installed folders, the readers, and the `git` runner, for tests. */
export type OrphanedUnitsDependencies = ShippedDependencies & {
    shippedDir?: string; installedDir?: string; readDir?: typeof readdirSync;
    git?: GitRunner;
};

/** Whether an orphan has no commit on any ref (`never`), or its history could not be read. */
export type UnknownOriginInput = { never: boolean; };
