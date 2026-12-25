import type { existsSync, readFileSync } from "node:fs";
import type { ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";
import type { WindowEnd } from "./index.types.ts";

/** Runs `systemctl --user` with an argument list, and gives its output. */
export type SystemctlRunner = (arguments_: string[]) => string;

/** The options of `unitState`: the shipped and installed folders, the readers, and `systemctl`, for tests. */
export type UnitStateOptions = ShippedDependencies & {
    shippedDir?: string; installedDir?: string;
    read?: typeof readFileSync; exists?: typeof existsSync;
    systemctl?: SystemctlRunner;
};

/** The part of a unit's state that says whether its timer window ended on its own. */
export type UnitTimerState = { enabled: string | null; windowEnded?: WindowEnd | null; };

/** One shipped unit's state: its installed copy, what systemd says about it, and its timer window. */
export type UnitState = {
    unit: string; present: boolean; current: boolean | null; identityRevert: string[];
    enabled: string | null; active: string | null; windowEnded?: WindowEnd | null;
};

/** Whether the installed copy of a unit exists and matches the shipped one, and the identity lines only the installed copy holds. */
export type InstalledCopy = { present: boolean; current: boolean | null; identityRevert: string[]; };

/** What systemd answers for one unit: whether it is enabled, and whether it is active. */
export type UnitAnswers = { enabled: string | null; active: string | null; };

/** The part of a failed `systemctl` run that holds the word systemd printed before it failed. */
export type ProcessFailure = { stdout?: unknown };
