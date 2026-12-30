import type { lstatSync, rmSync } from "node:fs";

import type { KeepDependencies } from "../keep-previous.types.ts";
import type { ShippedDependencies } from "../shipped-unit-texts-and-declarations.ts";
/** What the removal is given: the host, the installed directory, and the seams that read it, change it and change the manager. */
export type RemovalDependencies = ShippedDependencies & Pick<KeepDependencies, "write"> & {
  installedDir?: string;
  systemctl: (commandArguments: string[]) => string;
  rm?: typeof rmSync;
  lstat?: typeof lstatSync;
  out?: (line: string) => void;
};

/** A unit of the tool that this host refuses, and the rule that refuses it. */
export type Unwanted = Readonly<{ unit: string; why: string }>;

/** The seams a removal is made with: the removal dependencies, and the logger every line of it is said through. */
export type Removal = RemovalDependencies & { out: (line: string) => void };
