/**
 * The settings that name a file, each confined to where such a file may be.
 */

import { join, resolve, sep } from "node:path";

import { folderOf } from "../../lib/state-files/settings-root.ts";
import type { DeclaredFolders } from "../../lib/state-files/settings-root.types.ts";
import type { Place, SecretAnchor } from "../config.types.ts";
import { describe, refusalAt } from "./refusal.ts";

/** Where a secret reference may point, relative to the home directory. */
export const SECRET_DIRECTORY = ".config/agent-org";

/**
 * OPT-IN: an absent key is `null` and there is one destination. A present one is held to the same confinement as `chairmanFile`.
 * It names the file that holds the chat id of the one-way announcements channel, so no file the tool reads holds that id.
 * @param value the path as the key holds it, or undefined when the key is absent
 * @param field the key's name, which a refusal names
 * @param anchor the home directory and the place the key is read from
 */
export function readOptionalSecretReference(value: unknown, field: string, anchor: SecretAnchor): string | null {
  return value === undefined ? null : readSecretReference(value, field, anchor);
}

/**
 * A reference to a secret-bearing file, resolved against the home directory and confined to `~/.config/agent-org/`.
 * The file's content is never read here, and a path that climbs out is refused so the secret reader's error cannot describe a file such as `/etc/shadow`.
 * @param value the path as the key holds it
 * @param field the key's name, which a refusal names
 * @param anchor the home directory and the place the key is read from
 * @param anchor.home the home directory that `~` and the secret directory are under
 * @param anchor.place the file and dotted key a refusal names
 */
export function readSecretReference(value: unknown, field: string, { home, place }: SecretAnchor): string {
  if (typeof value !== "string" || value === "") {
    throw refusalAt(place, field, `it must be a non-empty string, not ${describe(value)}`);
  }
  const directory = join(home, SECRET_DIRECTORY);
  const resolved = resolve(value.startsWith("~/") ? join(home, value.slice(2)) : value);
  if (!resolved.startsWith(directory + sep)) {
    throw refusalAt(place, field, `\`${value}\` is not a file under ~/${SECRET_DIRECTORY}/ (a secret is read by reference from there and nowhere else)`);
  }
  return resolved;
}

/**
 * THE MILESTONES FILE IS OPT-IN: an absent key is `null`. A present one is a path inside the project, resolved against its root. `folders` is null for a ticket-only host, which has no project to hold one.
 * The project owns that file, and its content is read by `sources/milestones.ts` and checked by `messaging:check`, never by this module.
 * @param value the `milestones` path as the file holds it, or undefined when the key is absent
 * @param folders the project's checkout and settings folders, or null for a ticket-only host
 * @param place the file and dotted key a refusal names
 */
export function readMilestonesPath(value: unknown, folders: Readonly<DeclaredFolders> | null, place: Place): string | null {
  if (value === undefined) return null;
  if (folders === null) throw refusalAt(place, "milestones", "a ticket-only host has no project to hold a milestones file");
  if (typeof value !== "string" || value === "") throw refusalAt(place, "milestones", `it must be a non-empty path, not ${describe(value)}`);
  const root = folderOf(value, folders);
  const resolved = resolve(root, value);
  if (!resolved.startsWith(resolve(root) + sep)) {
    throw refusalAt(place, "milestones", `\`${value}\` is not a file inside the project (the declaration is the project's own and is read from there)`);
  }
  return resolved;
}
