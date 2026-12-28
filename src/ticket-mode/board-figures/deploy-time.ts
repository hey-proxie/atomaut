// @ts-check
/**
 * When the release the board runs was deployed (HEY-497): every update makes the tool's `current` link anew (`swapCurrent`), so the link's own modification time is that moment. It survives a restart on the same
 * release, and a rollback gets a time of its own.
 */
import { lstat, readlink } from "node:fs/promises";
import { basename, dirname } from "node:path";

import { TOOL_ROOT } from "../../install/paths.ts";
import { currentLink } from "../../install/tool-copy/tool-versions.ts";
import { versionNameOf } from "../../lib/versions/version-folder-name.ts";
import type { Deploy } from "./flow-figures.types.ts";

/**
 * The deploy of the code at `root`, or null when it is no version folder (a checkout) or `current` names another version.
 * @param root the folder the board's code is at
 */
export async function deployOf(root: string = TOOL_ROOT): Promise<Deploy | null> {
  const version = versionNameOf(root);
  if (version === null) return null;
  const link = currentLink(dirname(dirname(root)));
  if (basename(await readlink(link)) !== version) return null;
  const { mtimeMs } = await lstat(link);
  return { version, at: mtimeMs };
}
