// @ts-check
/**
 * Which version the code in a folder is. A leaf: it imports nothing of the tool, so a settings reader can say its version (HEY-399).
 */
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import type { PackageVersionFields, TextReader } from "./version-folder-name.types.ts";

/**
 * The version the code at `root` is: its folder's name when it is a version folder, else `v<package.json version>` (a checkout install). Null when neither can be read.
 * @param root the folder the code is at
 * @param read the reader of its `package.json`; a test replaces it
 */
export function toolVersionAt(root: string, read: TextReader = (path) => readFileSync(path, "utf8")): string | null {
  const named = versionNameOf(root);
  if (named !== null) return named;
  return packagedVersionAt(root, read);
}

function packagedVersionAt(root: string, read: TextReader): string | null {
  try {
    const { version } = JSON.parse(read(join(root, "package.json"))) as PackageVersionFields;
    return typeof version === "string" ? `v${version}` : null;
  } catch {
    return null;
  }
}

/**
 * The version folder's name (`v0.273.0`, or `main-1a2b3c4`) when `root` is a folder under a `versions/` directory, else null.
 * @param root the folder to name
 */
export function versionNameOf(root: string): string | null {
  return basename(dirname(root)) === "versions" ? basename(root) : null;
}
