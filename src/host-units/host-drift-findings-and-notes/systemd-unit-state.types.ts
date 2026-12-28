import type { existsSync, readFileSync } from "node:fs";

import type { ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";

/** Runs `systemctl --user` with an argument list, and gives its output. */
export type SystemctlRunner = (arguments_: string[]) => string;

/** The options of `unitState`: the shipped and installed folders, the readers, and `systemctl`, for tests. */
export type UnitStateOptions = ShippedDependencies & {
    shippedDir?: string; installedDir?: string;
    read?: typeof readFileSync; exists?: typeof existsSync;
    systemctl?: SystemctlRunner;
};

/** One shipped unit's state: its installed copy and what systemd says about it. */
export type UnitState = {
    unit: string; present: boolean; current: boolean | null; identityRevert: string[];
    enabled: string | null; active: string | null;
};

/** Whether the installed copy of a unit exists and matches the shipped one, and the identity lines only the installed copy holds. */
export type InstalledCopy = { present: boolean; current: boolean | null; identityRevert: string[]; };

/** What systemd answers for one unit: whether it is enabled, and whether it is active. */
export type UnitAnswers = { enabled: string | null; active: string | null; };

/** The part of a failed `systemctl` run that holds the word systemd printed before it failed. */
export type ProcessFailure = { stdout?: unknown };
