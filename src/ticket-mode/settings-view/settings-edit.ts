// @ts-check
/** A secret's contents are never read: a key file is named by its path, and `exists` is a stat, not a read. */
import { createHash } from "node:crypto";
import { chmodSync, closeSync, copyFileSync, existsSync, fsyncSync, openSync, readFileSync, realpathSync,renameSync, rmSync, statSync, writeFileSync } from "node:fs";

import { spliceJson } from "./json-edit.ts";
import type { Change, CheckedBackupRequest,DeclarationEdits, EditFile, EditOptions, FileSystem, PlanRequest, Preview, RestoreResult, SaveRequest, SaveResult } from "./settings-edit.types.ts";
import { locate, objectOfText, SettingsEditRefusalError, verdictOf } from "./settings-edit/file-reading.ts";
import { replaceWhole } from "./settings-edit/replace-file.ts";
import { resolvedChange, restoredChanges } from "./settings-edit/shown-changes.ts";
import { messagingRefusal, ticketHostMessagingRefusal } from "./settings-verdict.ts";

export const NODE_FS: FileSystem = {
  readFile: (path) => readFileSync(path, "utf8"),
  writeFile: (path, text, mode) => {
    writeFileSync(path, text, { mode });
    chmodSync(path, mode);
  },
  fsync: (path) => {
    const fd = openSync(path, "r+");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  },
  copyFile: (from, to) => copyFileSync(from, to),
  chmod: (path, mode) => chmodSync(path, mode),
  rename: (from, to) => renameSync(from, to),
  remove: (path) => rmSync(path, { force: true }),
  exists: (path) => existsSync(path),
  mode: (path) => statSync(path).mode & 0o777,
  realpath: (path) => realpathSync(path),
};

/** The note a project.json change carries: the file is part of the project's checkout, and the change is not committed. */
export const PROJECT_NOTE = "project.json is part of the project's checkout: this change is not committed, and until it is committed or restored the primary reports a dirty tree. The backup project.json.bak is untracked, so it does not make the tree dirty.";

/**
 * The `base` of a file as a save checks it: what the page holds to say which text it read. Reads the file and writes nothing.
 * @param options the file locations and the file operations
 * @param file the file whose base is read
 */
export async function baseOf(options: EditOptions, file: EditFile): Promise<string> {
  const located = await locate(options, file, options.fs ?? NODE_FS);
  return createHash("sha256").update(located.text).digest("hex");
}

/**
 * What a save would change, for the page to show before it asks to confirm. Writes nothing.
 * @param options the file locations and the file operations
 * @param file the file a save would change
 * @param changes the changes a save would make
 */
export async function previewEdit(options: EditOptions, file: EditFile, changes: readonly Change[]): Promise<Preview> {
  const fs = options.fs ?? NODE_FS;
  const plan = await planned({ options, file, changes, fs });
  return { file, base: plan.base, changes: plan.changes, note: file === "project.json" ? PROJECT_NOTE : null };
}

/**
 * The new text with the changes made, checked by the readers, with what each change shows. Throws the refusal the page shows.
 * The readers decide on the text that would be written: the whole new text must pass, not only the changed key, since a file already refused on another field must not become one the board cannot load.
 * A dangerous key asks for its confirmation only when its value changes, since a save that leaves it as it is changes nothing it could break.
 * @param request the file locations, the file to change, the changes to make and the file operations a save makes
 */
async function planned(request: PlanRequest) {
  const { options, file, changes, fs } = request;
  if (changes.length === 0) throw new SettingsEditRefusalError("name a change to save");
  const located = await locate(options, file, fs);
  const current = objectOfText(located.text, located.path);
  const resolved = changes.map((change) => resolvedChange(request, current, change));
  const next = spliceJson(located.text, resolved.map((r) => r.edit));
  const refusal = await verdictOf({ file, text: next, path: located.path, hostPath: options.hostPath, judge: options.plugins === true ? (file === "project.json" ? messagingRefusal : ticketHostMessagingRefusal) : undefined });
  if (refusal !== null) throw new SettingsEditRefusalError(refusal);
  return { ...located, base: createHash("sha256").update(located.text).digest("hex"), next, changes: resolved.map((r) => r.shown), dangerous: resolved.filter((r) => r.shown.dangerous !== null && r.shown.changed) };
}

/**
 * A save: the preview again, with the file's `base` and the dangerous keys named, then the backup and the replacement. It is refused when the file changed since the page read it, or a dangerous key is not confirmed, so no script skips the page's second step.
 * @param options the file locations and the file operations
 * @param file the file to change
 * @param request the changes to save and the answer to them
 * @param request.changes the changes to save
 * @param request.answer the file's base as the page read it, and the dangerous keys it confirmed
 */
export async function saveEdit(options: EditOptions, file: EditFile, request: SaveRequest): Promise<SaveResult> {
  const { changes, answer } = request;
  const fs = options.fs ?? NODE_FS;
  const plan = await planned({ options, file, changes, fs });
  if (answer.base !== plan.base) throw new SettingsEditRefusalError("the file changed since you looked: read it again");
  const confirmed = answer.confirmed ?? [];
  for (const { shown } of plan.dangerous) {
    if (!confirmed.includes(shown.key)) throw new SettingsEditRefusalError(`${shown.key} is dangerous and needs a second confirmation that names it. It can break this: ${shown.dangerous}`);
  }
  const backup = replaceWhole(fs, plan.path, plan.next);
  return { file, changes: plan.changes, backup, note: file === "project.json" ? PROJECT_NOTE : null };
}

/**
 * A doctor repair's write to the project's declaration (HEY-8), which `options` locate, of a key the Settings page describes none of: the edits `edits` asks for of the file as it reads now, checked by its
 * reader, then the backup and the replacement. Answers the backup's path, or null when `edits` asks for none. THROWS what the reader refuses, and writes nothing then.
 */
export async function editProjectDeclaration(options: EditOptions, edits: DeclarationEdits): Promise<string | null> {
  const fs = options.fs ?? NODE_FS;
  const located = await locate(options, "project.json", fs);
  const wanted = edits(objectOfText(located.text, located.path));
  if (wanted.length === 0) return null;
  const next = spliceJson(located.text, wanted);
  const refusal = await verdictOf({ file: "project.json", text: next, path: located.path, hostPath: options.hostPath });
  if (refusal !== null) throw new SettingsEditRefusalError(refusal);
  return replaceWhole(fs, located.path, next);
}

/**
 * Restore the backup: the backup's text must pass the readers, and the file and its backup swap, so a restore can itself be undone. A key this page does not describe is said to need the board restarted, since the page cannot say when it is read.
 * @param options the file locations and the file operations
 * @param file the file to restore
 */
export async function restoreBackup(options: EditOptions, file: EditFile): Promise<RestoreResult> {
  const fs = options.fs ?? NODE_FS;
  const current = await locate(options, file, fs);
  const text = await checkedBackup({ options, file, fs, current });
  const before = objectOfText(current.text, current.path);
  const after = objectOfText(text, `${current.path}.bak`);
  const changes = restoredChanges({ file, before, after, fs });
  replaceWhole(fs, current.path, text);
  return { file, changes };
}

async function checkedBackup(request: CheckedBackupRequest): Promise<string> {
  const { options, file, fs, current } = request;
  const backup = `${current.path}.bak`;
  if (!fs.exists(backup)) throw new SettingsEditRefusalError(`there is no backup of ${file} to restore`);
  const text = fs.readFile(backup);
  const refusal = await verdictOf({ file, text, path: current.path, hostPath: options.hostPath });
  if (refusal !== null) throw new SettingsEditRefusalError(`the backup is refused by the readers, so it is not restored: ${refusal}`);
  return text;
}
