/**
 * module: what the macOS `listener` service needs that `service.ts` does not -- the node path a microphone grant keeps, and the variable that turns a refusal into exit 0 (HEY-71)
 *
 * macOS gives the microphone to the PROGRAM LAUNCHD STARTS, by its path. A Homebrew node's real path holds its version (`/opt/homebrew/Cellar/node/25.1.0/bin/node`), so `brew upgrade` moves the program and the
 * grant stays behind, with no error: the microphone then records silence. Homebrew keeps a symlink that does not move, `<prefix>/opt/node/bin/node`, so that is the path the unit runs. Whether the grant follows the
 * symlink to the real file is something only a Mac can say, and the listener's own silence check (`plugins/voice/capture.ts`) and doctor name the grant when it does not.
 *
 * THIS FILE IMPORTS NOTHING FROM `service.ts` (which imports it), so `listen.ts` can read the variable's name without loading the service writer.
 */
/**
 * The variable the listener's plist sets to `0`. launchd has no `RestartPreventExitStatus=`: the one way to not restart a refusal is to exit 0 on it, since `KeepAlive { SuccessfulExit = false }` restarts
 * only a non-zero exit. `messaging/listen.ts` exits 0 on a refusal when it is `0`; the systemd unit and a hand run do not set it, so they exit 2 as they did.
 */
export const LISTENER_REFUSED_EXIT_ENV = "AGENT_ORG_REFUSED_EXIT";

/** `<prefix>/Cellar/<formula>/<version>/bin/node`, for `node` and the versioned formulae (`node@22`). */
const CELLAR_NODE = /^(.*)\/Cellar\/(node(?:@[0-9]+)?)\/[^/]+\/bin\/node$/;

/**
 * The path to run `execPath` by: Homebrew's `<prefix>/opt/<formula>/bin/node` for a node in the Cellar, when that file exists, and `execPath` itself otherwise (nvm, a node.org install and a Linux node keep
 * a path that names their version, and the doctor row and the README say what that costs). PURE over `exists`.
 */
export function stableNode(execPath: string, exists: (path: string) => boolean): string {
  const match = CELLAR_NODE.exec(execPath);
  if (match === null) return execPath;
  const stable = `${match[1]}/opt/${match[2]}/bin/node`;
  return exists(stable) ? stable : execPath;
}
