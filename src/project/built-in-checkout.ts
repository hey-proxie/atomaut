/**
 * Not in `acceptance-commands.ts`: importing it there closes a cycle (a temporal-dead-zone error in `project-roles.ts`) and pulls `productRegionsOf`, which needs a token, into every test of that file.
 */
import { declaredRegionFiles } from "../specs/region-paths.ts";
import { HostConfigRefusal, homeHostConfig } from "../host/host-config.ts";
import { ProjectDeclarationRefusal, homeProjectDeclaration } from "./project-config.ts";
import { rowTracker } from "../row-tracker.ts";

/**
 * The clone of the repository this row is built in, when that is a declared second tracker's. The tracker is `rowTracker`'s answer off the
 * Region, the one `row-file` files by, and the clone is the host's `clones.<key>`, the read `row-claim --tracker` makes for a keyed worktree.
 * `null` for the home tracker (its clone is the primary checkout) and for `cannot tell`: no declaration is readable, as on a CI runner,
 * so the check is skipped rather than passed. Only a missing declaration reads as cannot tell; any other failure (a git that cannot list
 * the Region) is an error, not a pass.
 * @param body the row's body, which declares the files the row touches
 */
export function builtInCheckoutOf(body: string): string | null {
  const configs = readHomeConfigs();
  if (configs === null) return null;
  const { declaration, host } = configs;
  const { tracker } = rowTracker(declaredRegionFiles(body), declaration, declaration.tracker);
  if (tracker.key === "") return null;
  return host.clones?.[tracker.key] ?? null;
}

function readHomeConfigs(): {
  declaration: ReturnType<typeof homeProjectDeclaration>;
  host: ReturnType<typeof homeHostConfig>;
} | null {
  try {
    return { declaration: homeProjectDeclaration(), host: homeHostConfig() };
  } catch (error) {
    if (error instanceof HostConfigRefusal || error instanceof ProjectDeclarationRefusal) return null;
    throw error;
  }
}
