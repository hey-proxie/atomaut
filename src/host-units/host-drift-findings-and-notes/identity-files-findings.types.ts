import type { readFileSync } from "node:fs";

import type { CodeHostWrapper } from "../../plugins/contracts/code-host.ts";
import type { ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";
import type { defaultGitConfig } from "./git-identity-notes.ts";

/** The options of `ownedIdentityFiles`: the host, the folders the files go in, and the readers, for tests. */
export type OwnedIdentityDependencies = ShippedDependencies & {
    shippedDir?: string; scriptDir?: string; workersDir?: string; leadsDir?: string; seatDir?: string;
    read?: typeof readFileSync; wrapper?: CodeHostWrapper;
};

/** The options of `hostIdentityDrift`: the owned files' options, and the git config to read, for tests. */
export type HostIdentityDependencies = OwnedIdentityDependencies & {
    gitConfigPath?: string;
    gitConfig?: typeof defaultGitConfig;
};

/** The options of `wrapperOf`: the wrapper to use in place of the active code host's. */
export type WrapperOfOptions = { wrapper?: CodeHostWrapper };

/** An installed identity file that differs from the shipped one, or is missing. */
export type CopyMismatchInput = { label: string; target: string; installed: string | null; };

/** The inputs of the account text files: the options, and the two account folders they are kept in. */
export type AccountTextInput = { dependencies: OwnedIdentityDependencies; leadsFolder: string; workersFolder: string; };

/** The options of `seatWrapperFiles`: the shipped scripts, and the seat folder when a caller names one. */
export type SeatWrapperDependencies = ShippedDependencies & { scriptDir?: string; seatDir?: string; };
