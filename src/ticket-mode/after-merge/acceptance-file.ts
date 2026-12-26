// @ts-check
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Whether the tool folder holds the acceptance file of a pull request of ticket `key`: a file of `.acceptance/` named `<key>-…`, `…~<key>-…` or `<word>-<key>-…` (a branch such as `admin/<key>-…` written with a dash for its `/`), in any case.
 * A key later in a name does not count: names mention other tickets.
 * Every pull request of the tool carries one, and a release ships the files of everything merged into it, so the file shows the change is in the release.
 * @param toolRoot the tool folder this instance runs from
 * @param key the ticket's key
 */
export function hasAcceptanceFile(toolRoot: string, key: string): boolean {
  const directory = join(toolRoot, ".acceptance");
  if (!existsSync(directory)) return false;
  const named = new RegExp(`(?:^(?:[^~-]+-)?|~)${key.toLowerCase()}-`);
  return readdirSync(directory).some((name) => named.test(name.toLowerCase()));
}
