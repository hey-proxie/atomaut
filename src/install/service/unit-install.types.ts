// @ts-check
/** The types of `unit-install.ts`: what a unit is installed from, and where its warnings go. */
import type { Unit, WarnLine } from "./index.types.ts";

/** A unit to put in place, and where a warning about it goes: stderr when `warn` is not given. */
export type UnitInstall = { unit: Unit; warn?: WarnLine };
