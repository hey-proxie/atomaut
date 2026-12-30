/** The install of the owned identity files, each written atomically with its previous copy kept. */

import { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";

import { homeHostConfig } from "../../host/host-config.ts";
import type { IdentityFileWrite, IdentityInstall, IdentityInstallOptions } from "../gh-wrapper-and-notes.types.ts";
import { ownedIdentityFiles, wrapperFile, wrapperOf } from "../host-drift-findings-and-notes/identity-files-findings.ts";
import { keepPrevious, textIfThere } from "../keep-previous.ts";
import { writeOwnedFile } from "../owned-file-write.ts";
import { writeGhWrapper } from "./wrapper-write.ts";

/**
 * Write every owned identity file, each ATOMICALLY (a temp file in the same directory, then a rename): `gh`
 * is executed by every agent, so a half-written copy is a broken `gh` for the whole org for as long as the
 * write takes. IDEMPOTENT, like `hostUnitsInstall`. Refuses rather than writing an unreadable source, and refuses the `gh` wrapper that
 * `writeGhWrapper` refuses, unless `allowNoApps` says the host really dropped its Apps. The org's own pass (`onlyChanged`) goes on past a refusal,
 * so a refused `gh` wrapper does not keep the launcher from being installed.
 * @param deps where the identity files go, and the file system calls that write them
 * @param deps.mkdir creates the directory the files are in
 * @param deps.write writes each temp file
 * @param deps.chmod sets the mode on each temp file
 * @param deps.rename moves each temp file over its target
 * @param deps.out where progress lines go, stdout by default
 * @param deps.allowNoApps lets a wrapper that names no App be written, when the host really dropped its Apps
 * @param deps.onlyChanged leaves a file that is already current alone
 * @param deps.runsFrom the folder of the tool this process runs from, which `writeGhWrapper` compares with the host's tool
 * @returns the paths it wrote
 */
export function hostIdentityInstall({ mkdir = mkdirSync, write = writeFileSync, chmod = chmodSync,
  rename = renameSync, out = (line) => process.stdout.write(line), allowNoApps = false, onlyChanged = false, runsFrom, ...where }: IdentityInstallOptions = {}): string[] {
  const wrapper = wrapperOf(where);
  const gh = wrapper === null ? null : wrapperFile(wrapper, where).target;
  return installAllOwnedFiles({ where, wrapper, gh, onlyChanged, allowNoApps, runsFrom, mkdir, write, chmod, rename, out });
}

function installAllOwnedFiles(install: IdentityInstall): string[] {
  const refused: string[] = [];
  const written = ownedIdentityFiles(install.where).flatMap((file) => installOrNoteRefusal(file, install, refused));
  if (refused.length > 0) throw new Error(refused.join("; "));
  return written;
}

function installOrNoteRefusal(file: ReturnType<typeof ownedIdentityFiles>[number], install: IdentityInstall, refused: string[]): string[] {
  try {
    return installOwnedFile(file, install);
  } catch (error) {
    if (!install.onlyChanged) throw error;
    return noteRefusal(refused, error);
  }
}

/**
 * Writes one owned file and keeps its previous copy only after the write, so a `gh` wrapper that `writeGhWrapper` refuses leaves no copy beside a file that was not replaced.
 * @param file the owned file: its label, target path, mode, expected text and any move note
 * @param file.label the name the file is reported by
 * @param file.target the path the file is written to
 * @param file.mode the file mode
 * @param file.expected the text the file must hold, or null when the shipped copy could not be read
 * @param file.moved a line printed after the install, when set
 * @param install the install's writers and options
 */
function installOwnedFile({ label, target, mode, expected, moved }: ReturnType<typeof ownedIdentityFiles>[number], install: IdentityInstall): string[] {
  if (expected === null) throw new Error(`cannot install ${label}: the shipped copy could not be read`);
  const { where, write, out } = install;
  const previous = textIfThere(target, where.read);
  if (previous === expected && install.onlyChanged) return [];
  writeIdentityFile({ target, mode, text: expected }, install);
  keepPrevious(target, { previous, next: expected }, { read: where.read, write, mode, out: (line) => out(`${line}\n`) });
  out(`installed ${target}\n`);
  if (moved !== undefined) out(`${moved}\n`);
  return [target];
}

function writeIdentityFile(file: IdentityFileWrite, { where, wrapper, gh, allowNoApps, runsFrom, mkdir, write, chmod, rename }: IdentityInstall): void {
  const writers = { mkdir, write, chmod, rename };
  if (wrapper !== null && file.target === gh) writeGhWrapper({ ...file, ...writers, host: where.host ?? homeHostConfig(), allowNoApps, runsFrom, read: where.read, wrapper });
  else writeOwnedFile({ ...file, ...writers });
}

function noteRefusal(refused: string[], error: unknown): string[] {
  refused.push(String((error as Error)?.message ?? error));
  return [];
}
