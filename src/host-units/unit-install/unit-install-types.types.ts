import type { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import type { AlertRulesSeams } from "../../monitoring/alert-rules/refresh-alert-rules.types.ts";
import type { Place } from "../../monitoring/install.types.ts";
import type { DashboardSeams } from "../../monitoring/project-dashboards/project-dashboards.types.ts";
import type { RefreshSeams } from "../../monitoring/refresh.types.ts";
import type { StoreSettingsSeams } from "../../monitoring/store-settings/store-settings.types.ts";
import type { ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";
/** The units one pass wrote: `fresh` held no copy before, `changed` replaced a different one. */
export type UnitWrites = { fresh: string[]; changed: string[]; before: Map<string, string | null> };

/** What both installs of the units are given: the host, the shipped and installed directories, and the seams that touch them. */
export type UnitsInstallDependencies = ShippedDependencies & {
  installedDir?: string; systemctl?: (commandArguments: string[]) => string; systemctlRead?: (commandArguments: string[]) => string; cwdOf?: (pid: number) => string; node?: string;
  write?: typeof writeFileSync; mkdir?: typeof mkdirSync; rm?: typeof rmSync;
  git?: (commandArguments: string[]) => string; out?: (line: string) => void;
  /** Where the collector is installed and what runs its commands, for the steps that refresh its rules, the store's settings and its dashboards (a test's). */
  monitoring?: Readonly<{ place: Place; seams: RefreshSeams; dashboards?: Partial<DashboardSeams>; store?: Partial<StoreSettingsSeams>; alerts?: Partial<AlertRulesSeams> }>;
};

/** What a reading of the installed units is given: where they are, and the seams that read them. */
export type UnitReadDependencies = ShippedDependencies & { installedDir?: string; readDir?: typeof readdirSync; read?: typeof readFileSync; home?: string };

/** One step of the unattended install: the name its failure is said under, and what it does. */
export type UpkeepStep = Readonly<{ name: string; run: () => unknown }>;
