/** Test support: a version folder, as the tests of the UI build and of `current` make one. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { VersionFolderOptions } from "./ui-asset.types.ts";

/**
 * A version folder as `buildVersion` has it: a `package.json` that declares a UI build or not.
 * @param root the temporary root the versions folder is made in
 * @param name the version folder's name, such as `v0.5.0`
 * @param options the options of the version folder
 * @param options.shipsUiBuild whether the package.json declares a UI build
 */
export function versionFolder(root: string, name: string, { shipsUiBuild }: VersionFolderOptions): string {
  const folder = join(root, "versions", name);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "package.json"), `${JSON.stringify({ name: "atomaut", ...(shipsUiBuild && { atomaut: { shipsUiBuild: true } }) })}\n`);
  return folder;
}

export function addEmptyBin(folder: string): void {
  mkdirSync(join(folder, "src"), { recursive: true });
  writeFileSync(join(folder, "src", "bin.ts"), "");
}
