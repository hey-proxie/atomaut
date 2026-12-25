import type { UnitsSpendingGhDependencies } from "./gh-spawn-reach.types.ts";

/** The options of `identityDrift`: the options of the spawn reach, and the units that may act as the person. */
export type IdentityDriftDependencies = UnitsSpendingGhDependencies & { humanAllowed?: Record<string, string>; };

/** The input of `humanAccountOf`: the options of the check, and the pattern of the person's own config directory. */
export type HumanAccountInput = { dependencies: UnitsSpendingGhDependencies; humanConfig: RegExp; };
