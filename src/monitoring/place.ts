/**
 * Where the installer puts the monitoring stack's files. A module of its own, so that the board can ask where the store is without loading the installer and its synchronous calls (HEY-534).
 * @module
 */
import { homedir } from "node:os";
import { join } from "node:path";

import type { Place } from "./install.types.ts";

/** The stack's name: its data folder's, and its Compose project's. */
export const PROJECT = "atomaut-monitoring";

/**
 * The places of an installation under `home`.
 * @param home the home folder of the user it is installed for
 */
export function defaultPlace(home: string = homedir()): Place {
  return { dir: join(home, ".local/share", PROJECT), unitDir: join(home, ".config/systemd/user"), sshDir: join(home, ".ssh"), hostKeyFile: "/etc/ssh/ssh_host_ed25519_key.pub" };
}
