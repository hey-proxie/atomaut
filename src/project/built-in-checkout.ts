/**
 * Not in `acceptance-commands.ts`: importing it there closes a cycle (a temporal-dead-zone error in `project-roles.ts`) and pulls `productRegionsOf`, which needs a token, into every test of that file.
 */
import { homeHostConfig, HostConfigRefusalError } from "../host/host-config.ts";
import { rowTracker } from "../row-file/row-tracker.ts";
import { declaredRegionFiles } from "../specs/region-paths.ts";
import type { HomeConfigs, HomeConfigsReader } from "./built-in-checkout.types.ts";
import { homeProjectDeclaration, ProjectDeclarationRefusalError } from "./project-config.ts";

/**
 * The clone of the repository this row is built in, when that is a declared second tracker's. The tracker is `rowTracker`'s answer off the
 * Region, the one `row-file` files by, and the clone is the host's `clones.<key>`, the read `row-claim --tracker` makes for a keyed worktree.
 * `null` for the home tracker (its clone is the primary checkout) and for `cannot tell`: no declaration is readable, as on a CI runner,
 * so the check is skipped rather than passed. Only a missing declaration reads as cannot tell; any other failure (a git that cannot list
 * the Region) is an error, not a pass.
 * @param body the row's body, which declares the files the row touches
 * @param read reads the project's and the host's declarations, null when either is not readable
 */
export function builtInCheckoutOf(body: string, read: HomeConfigsReader = readHomeConfigs): string | null {
  const configs = read();
  if (configs === null) return null;
  const { declaration, host } = configs;
  const { tracker } = rowTracker(declaredRegionFiles(body), declaration, declaration.tracker);
  if (tracker.key === "") return null;
  return host.clones?.[tracker.key] ?? null;
}

function readHomeConfigs(): HomeConfigs | null {
  try {
    return { declaration: homeProjectDeclaration(), host: homeHostConfig() };
  } catch (error) {
    if (error instanceof HostConfigRefusalError || error instanceof ProjectDeclarationRefusalError) return null;
    throw error;
  }
}
