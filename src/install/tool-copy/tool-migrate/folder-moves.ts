/** The folders' move to their new names: the state directories and the tool home, then what the host file says of them. */
import { hostFileRefusal, rewriteHostFilePaths } from "../../host/host-file-paths.ts";
import { isMovedAndPresent, isWaitingToMove, linkBackToOld } from "../../migration/folder-move.ts";
import type { Warn } from "../../migration/index.types.ts";
import { linkStateEntries, migrateStateDirectories, stateEntries, stateFolders } from "../../migration/state-directory-migration.ts";
import { migrateToolHome, pathAfterHomeMove, toolHomeFolder } from "../tool-home-migration.ts";
import type { Install } from "../tool-migrate.types.ts";
import type { Holding } from "./folder-moves.types.ts";

/**
 * Move the state directories and the tool home, then rewrite what the host file says of them. A host file that could not be rewritten holds every folder where it is, because its paths would lead
 * nowhere: the new paths are linked to the old folders, and the next update tries again. The host file's paths are renamed for the folders first: a path into `~/.cache/a11ign`
 * becomes one into `~/.cache/atomaut`, which an entry of that one then renames again.
 * @param install the install whose folders move
 * @param install.home the person's home
 * @param install.hostPath the host file's path
 * @param install.binDir the bin directory
 * @param warn where warnings go
 */
export function moveFolders({ home, hostPath, binDir }: Install, warn: Warn): string[] {
  const folders = [...stateFolders({ home, hostPath }), toolHomeFolder(home)];
  const refusal = hostFileRefusal(hostPath);
  if (refusal !== null && [...folders, ...stateEntries({ home, hostPath })].some(isWaitingToMove)) return holdFolders({ folders, home, hostPath }, refusal, warn);
  const moved = [...migrateStateDirectories({ home, hostPath, warn }), ...migrateToolHome({ home, binDir, warn })];
  const hostPathAfter = pathAfterHomeMove(hostPath, home);
  const renamed = [...folders, ...stateEntries({ home, hostPath: hostPathAfter })].filter(isMovedAndPresent);
  return [...moved, ...rewriteHostFilePaths({ hostPath: hostPathAfter, folders: renamed, home }, warn)];
}

/**
 * Leave the `folders` and the state entries under `home` where they are, for the `refusal` said on `warn`, and make each reachable at its new path; `hostPath` gates the entries.
 * The entries are listed after the folders are linked, so an older host's are found through the new name. @returns no line, since nothing moved
 */
function holdFolders({ folders, home, hostPath }: Holding, refusal: string, warn: Warn): string[] {
  warn(`atomaut update: no folder was moved to its new name, because ${refusal}`);
  for (const folder of folders) linkBackToOld(folder);
  linkStateEntries({ home, hostPath, warn });
  return [];
}
