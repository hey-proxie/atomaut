// @ts-check
/** `<tool>/current`: the version it names, and the one atomic swap that moves it. */
import { randomBytes } from "node:crypto";
import { existsSync, readlinkSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { basename, join } from "node:path";

import { isReleaseTag } from "../../../lib/versions/release-tag.ts";
import { doesDeclareUiBuild, hasUiBuild } from "../../update/ui-asset.ts";
import { currentLink, versionFolder } from "../tool-versions.ts";

/**
 * The version `<tool>/current` names, or null when there is no link.
 *
 * @param tool the tool's install directory
 */
export function currentVersionName(tool: string): string | null {
  try {
    return basename(readlinkSync(currentLink(tool)));
  } catch {
    return null;
  }
}

/** Whether the release `name`, unpacked in `folder`, declares a UI build and has none. The main channel never does: it has no Release to fetch a build from. */
const isLackingDeclaredUiBuild = (name: string, folder: string): boolean => isReleaseTag(name) && doesDeclareUiBuild(folder) && !hasUiBuild(folder);

/**
 * Point `<tool>/current` at `versions/<name>`: a new link is made beside it and renamed over it, the one atomic swap a link allows, so a service starting at any moment finds a whole tool. The target is
 * relative, so the home can move. REFUSES a version that is not built, and a release that declares a UI build and has none (A11-266): this is the one place `current` moves, so no caller can make a
 * board that shows "The UI build is missing". The main channel is exempt: it has no Release to fetch a build from (`ensureUiBuild`), and `doctor` fails on it.
 *
 * @param tool the tool's install directory
 * @param name the version to point `current` at
 */
export function swapCurrent(tool: string, name: string): void {
  const folder = versionFolder(tool, name);
  if (!existsSync(join(folder, "src", "bin.ts"))) throw new Error(`versions/${name} is not built, so current stays where it is`);
  if (isLackingDeclaredUiBuild(name, folder)) throw new Error(`versions/${name} declares a UI build and has none, so current stays where it is`);
  const link = currentLink(tool);
  const next = `${link}.${randomBytes(4).toString("hex")}.new`;
  symlinkSync(join("versions", name), next, "dir");
  renameOver(link, next);
}

function renameOver(link: string, next: string): void {
  try {
    renameSync(next, link);
  } catch (error) {
    rmSync(next, { force: true });
    throw error;
  }
}
