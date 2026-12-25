/**
 * The shapes the unit installs are given and reported with: the seams an install takes, what one pass wrote, the readings of the installed units, and one step of the unattended install.
 */
import { readdirSync, readFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { Place } from "../monitoring/install.types.ts";
import type { RefreshSeams } from "../monitoring/refresh.types.ts";
import { type ShippedDeps } from "./shipped-unit-texts-and-declarations.ts";

/** The units one pass wrote: `fresh` held no copy before, `changed` replaced a different one. */
export type UnitWrites = { fresh: string[]; changed: string[]; before: Map<string, string | null> };

/** What both installs of the units are given: the host, the shipped and installed directories, and the seams that touch them. */
export type UnitsInstallDeps = ShippedDeps & {
  installedDir?: string; systemctl?: (args: string[]) => string; systemctlRead?: (args: string[]) => string; cwdOf?: (pid: number) => string; node?: string;
  write?: typeof writeFileSync; mkdir?: typeof mkdirSync; rm?: typeof rmSync;
  git?: (args: string[]) => string; out?: (line: string) => void;
  /** Where the collector is installed and what runs its commands, for the step that refreshes its rules (a test's). */
  monitoring?: Readonly<{ place: Place; seams: RefreshSeams }>;
};

/** What a reading of the installed units is given: where they are, and the seams that read them. */
export type UnitReadDeps = ShippedDeps & { installedDir?: string; readDir?: typeof readdirSync; read?: typeof readFileSync; home?: string };

/** One step of the unattended install: the name its failure is said under, and what it does. */
export type UpkeepStep = Readonly<{ name: string; run: () => unknown }>;
