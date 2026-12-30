/** Which host's messaging the command runs on. */
import { hostFilePath } from "../../../install/paths.ts";
import { type MessagingSite, messagingSiteOf } from "../../config.ts";
import type { CommandDependencies } from "../reply-cli.types.ts";

/**
 * Where `dependencies` read the host's messaging (HEY-104, HEY-175): the blank root when the host file the command runs on, found as `messaging:listen` finds it, is a ticket-only host's (that host has
 * no project, and the liaison seat the board starts there runs from a folder of its own), else the directory `dependencies.root` names, as an absolute path.
 * @param dependencies the command's dependencies
 */
export function commandSite(dependencies: CommandDependencies): MessagingSite {
  return messagingSiteOf({ cwd: dependencies.root, hostPath: hostFilePath(dependencies.env, dependencies.home) });
}
