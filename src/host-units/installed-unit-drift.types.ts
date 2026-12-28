import type { readdirSync } from "node:fs";

import type { codexClientDaemonDrift } from "../agents/codex-drift.ts";
import type { pnpmDrift } from "../host/host-pnpm.ts";
import type { codexTrustDrift, hostIdentityDrift, humanLoginOnHost, identityDrift, supersededHostScripts, unitState } from "./host-drift-findings-and-notes.ts";
import type { ShippedDependencies } from "./shipped-unit-texts-and-declarations.ts";

/** The seams of the whole drift list: every check's seams, with the pnpm and codex seams of their own. */
export type HostUnitDriftOptions = Parameters<typeof unitState>[1] & Parameters<typeof supersededHostScripts>[0] & Parameters<typeof hostIdentityDrift>[0] & Parameters<typeof identityDrift>[0] & Parameters<typeof humanLoginOnHost>[0] & Parameters<typeof codexTrustDrift>[0] & { pnpm?: Parameters<typeof pnpmDrift>[0]; codexDrift?: Partial<Parameters<typeof codexClientDaemonDrift>[0]>; };

/** The seams the held checkout's install is read with: the host, the installed directory, the reads, and the command runner. */
export type HostInstallPendingSeams = ShippedDependencies & { installedDir?: string; run?: (commandArguments: string[]) => string; };

/** The seams the project's units directory is checked with: the installed directory, and the lister of a directory. */
export type EmptyProjectUnitsSeams = ShippedDependencies & { installedDir?: string; readDir?: typeof readdirSync; };

/** A test of a unit name: whether it is one the project says is its own. */
export type UnitNamePredicate = (name: string) => boolean;

/** The names a directory holds, or the error that stopped its listing. */
export type NamesOrError = { names: string[] } | { err: unknown };
