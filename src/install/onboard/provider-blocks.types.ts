import type { providerBlocksOf } from "./onboard-profile.ts";
import type { Catalog } from "../../plugins/manifest.ts";

/** The provider blocks a profile names, as onboard reads them. */
export type PlannedBlocks = ReturnType<typeof providerBlocksOf>;

/** The input of the blocks onboard writes: the profile's blocks, and whether the web terminal is set up. */
export type BlocksInput = Readonly<{ planned: PlannedBlocks | null; terminal: boolean }>;

/** The input of the providers onboard will write: the host file and its tickets, the profile's blocks, and the catalog. */
export type PlannedProvidersInput = Readonly<{ host: Record<string, unknown>; tickets: Record<string, unknown>; planned: PlannedBlocks | null; catalog: Catalog }>;

/** The blocks onboard writes, by name, each one optional. */
export type BlockMap = Record<string, Record<string, unknown> | undefined>;
