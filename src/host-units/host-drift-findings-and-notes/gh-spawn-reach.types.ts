import type { existsSync, readdirSync, readFileSync } from "node:fs";

import type { localImports } from "../../lib/local-import-closure.ts";
import type { ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";

/** The options of `unitsSpendingGh`: the shipped units, and the readers and paths that find them, for tests. */
export type UnitsSpendingGhDependencies = ShippedDependencies & {
  shippedDir?: string; readDir?: typeof readdirSync; read?: typeof readFileSync;
  exists?: typeof existsSync; imports?: typeof localImports; repoRoot?: string;
  scripts?: Record<string, string>;
};

/** One shipped `.service` that spends a `gh` identity: the file the spawn is reached through, and whether the reading was opaque. */
export type UnitSpending = { unit: string; via: string; opaque: boolean; declared: boolean; };

/** The input of `spendingOf`: the options of the walk, and the readers the walk shares. */
export type SpendingOfInput = { deps: UnitsSpendingGhDependencies; read: typeof readFileSync; rest: Omit<UnitsSpendingGhDependencies, "read">; };

/** The options of `ghSpawnReachedFrom`: the readers and paths of the walk, for tests. */
export type GhSpawnReachOptions = {
  read?: typeof readFileSync; exists?: typeof existsSync; imports?: typeof localImports;
  repoRoot?: string; scripts?: Record<string, string>;
};

/** The readers, paths and files already seen, that one walk of the spawn search shares. */
export type SpawnWalk = { read: typeof readFileSync; exists: typeof existsSync; imports: typeof localImports; repoRoot: string; scripts: Record<string, string>; seen: Set<string> };

/** What one file of the walk finds: the file that spawns `gh`, or the files it leads to. */
export type Visit = { spawner: string | null; leads: string[] };
