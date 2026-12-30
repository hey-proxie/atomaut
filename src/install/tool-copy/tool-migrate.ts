// @ts-check
/** What an update moves and rewrites on an install: the order of the folders, the units and the old checkout's pointers. */
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";

import { toolRootsInUse } from "../../ticket-mode/queue/queue-pins.ts";
import { readQueue } from "../instance-queue.ts";
import { migrateDeclaredState } from "../migration/declared-state-migration.ts";
import { finishMove } from "../migration/folder-move.ts";
import type { Warn } from "../migration/index.types.ts";
import { agentOrgHome } from "../paths.ts";
import type { Environment } from "../paths.types.ts";
import { migrateRenamedUnits, SERVICE_NAMES, UPDATER } from "../service.ts";
import { removeOldLauncher } from "../shell-command/old-launcher.ts";
import { replaceOldTerminal } from "../terminal-holder/after-update.ts";
import { environmentAfterHomeMove, hostFileBeforeHomeMove, pathAfterHomeMove, toolHomeFolder, toolHomePaths } from "./tool-home-migration.ts";
import type { HostAfterMove, Install, MigrateOptions } from "./tool-migrate.types.ts";
import { moveFolders } from "./tool-migrate/folder-moves.ts";
import { isOrgHost, leaveCheckout } from "./tool-migrate/leave-checkout.ts";
import { rewriteStaleUnits } from "./tool-migrate/unit-rewrite.ts";
import { currentLink, installedToolLink, versionNameOf } from "./tool-versions.ts";

/** The services an update renames before its own, which is last: an update that fails or is killed on the way then leaves the one that finishes it. */
const ALL_BUT_THE_UPDATER = SERVICE_NAMES.filter((name) => name !== UPDATER);

/**
 * Move the install's folders, rename its units, and point the units, the launcher and the host file's `tool` at `<tool>/current`. @returns one line per thing changed; none when everything already names
 * `current`. A systemd manager is told to reload, and the auto-update timer is restarted to take its new cadence; a launchd job's plist is rewritten and the job, when it is loaded, is loaded again from
 * it (A11-266).
 *
 * THE ORDER IS THE POINT (HEY-280). A tool home whose move was cut short gets its link before anything is read, because the host file, which says whether the state directories may move, is in it. The folders move first, so the instance the rename starts finds its state, and the live runs that hold herdr are read from the queue where it now is. Everything after
 * them works with the environment, tool and host file as they stand after the move. The auto-update's own unit is renamed last, and the rename is told the launchd job this process runs in
 * (`XPC_SERVICE_NAME`), which it must not boot out.
 * The units, the launcher and the host file's `tool` need no writing for the move: they name `current`, and an update moves that link.
 * It is idempotent, judged by the files: a second run, such as the old checkout's own timer firing before it is re-armed, rewrites and restarts nothing.
 * The checkout is left untouched: runs that started on it keep calling it.
 * @param given the install: the code the update came from, the tool's folder, the person's home, the update's environment, the service manager, the host file and the bin directory
 * @param given.warn where the move's `warn` sends its warnings; `console.error` by default
 */
export function migrateInstall({ warn = console.error, ...given }: MigrateOptions): string[] {
  finishMove(toolHomeFolder(given.home), warn);
  const install = { ...given, hostPath: hostFileBeforeHomeMove(given.hostPath, given.home) };
  const { oldRoot, home, binDir } = install;
  const lines = moveFolders(install, warn);
  const after = afterHomeMove(install);
  lines.push(...migrateState(home, after, warn), ...renameUnits({ install, after, warn }));
  if (versionNameOf(oldRoot) !== null || isOrgHost(after.hostPath)) return lines;
  lines.push(...leaveCheckout({ oldRoot, entry: after.entry, binDir, hostPath: after.hostPath }));
  rmSync(join(agentOrgHome(after.env, home), "plugins-deferred.json"), { force: true });
  return lines;
}

/**
 * Move the state the declared directory is owed, before the services are renamed and started again, so they find their files where they now look.
 * The directory is read from the host file as it stands `after` the move, under `home`, and a refusal is said on `warn`.
 */
function migrateState(home: string, after: ReturnType<typeof afterHomeMove>, warn: Warn): string[] {
  return migrateDeclaredState({ home, environment: { ...after.env, ATOMAUT_HOST: after.hostPath }, warn });
}

function afterHomeMove({ tool, home, hostPath, services, env }: Install) {
  const environmentAfter = environmentAfterHomeMove(services.env, home);
  const entry = currentLink(pathAfterHomeMove(tool, home));
  const moved = { ...services, toolRoot: entry, env: environmentAfter };
  return { env: environmentAfter, entry, hostPath: pathAfterHomeMove(hostPath, home), services: moved, renaming: { ...moved, env: { ...environmentAfter, XPC_SERVICE_NAME: env.XPC_SERVICE_NAME } } };
}

function renameUnits({ install, after, warn }: { install: Install; after: ReturnType<typeof afterHomeMove>; warn: Warn }): string[] {
  const { tool, home, binDir, env } = install;
  const renamed = migrateRenamedUnits(after.renaming, { names: ALL_BUT_THE_UPDATER, warn });
  const rewritten = rewriteStaleUnits({ entry: after.entry, env, services: after.services, warn });
  replaceOldTerminal(after.services, warn);
  const renamedUpdater = migrateRenamedUnits(after.renaming, { names: [UPDATER], warn });
  const launcher = removeOldLauncher({ binDir, toolHomes: [dirname(tool), ...Object.values(toolHomePaths(home))], toolRootsInUse: () => versionsHeld(after.env) }, warn);
  return [...renamed, ...rewritten, ...renamedUpdater, ...launcher];
}

/**
 * Where the host file of an install stands once {@link migrateInstall} ran, which may have moved its folder, the installed `current` link, and the version folders the runs hold, each read only when asked.
 * @param install the person's home, the tool's folder, the host file the update named and its environment
 * @param install.tool the tool's folder
 * @param install.home the person's home
 * @param install.hostPath the host file the update named
 * @param install.env the update's environment
 */
export function hostAfterMove({ home, tool, hostPath, env }: Pick<Install, "home" | "tool" | "hostPath" | "env">): HostAfterMove {
  return {
    hostPath: pathAfterHomeMove(hostFileBeforeHomeMove(hostPath, home), home), toolLink: () => installedToolLink(pathAfterHomeMove(tool, home)),
    heldRoots: () => versionsHeld(environmentAfterHomeMove(env, home)),
  };
}

/** The version folders the runs on the queue hold, or null when the queue that `environment` leads to cannot be read. */
function versionsHeld(environment: Environment): string[] | null {
  const queue = readQueue(environment);
  return queue === null ? null : toolRootsInUse(queue);
}
