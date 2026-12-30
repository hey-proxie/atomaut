/**
 * A module of one of the two checkouts, loaded by its path there.
 */

import { join } from "node:path";
import { pathToFileURL } from "node:url";

export function moduleOf(checkout: string, path: string) {
  return import(pathToFileURL(join(checkout, path)).href);
}
