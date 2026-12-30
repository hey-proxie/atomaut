import type { EditFile, SettingsView } from "../../api/types.ts";
import type { RestoreBackupsProps } from "./RestoreBackups.types.ts";

/**
 * A project's declaration is edited when this machine declares one, which its rows or its refusal show.
 * @param view the Settings page's view, which lists the machine's files and their refusals
 */
export const isProjectDeclared = (view: SettingsView): boolean =>
  view.refusals.some(({ file }) => file === "project.json") || view.groups.some(({ rows }) => rows.some(({ file }) => file === "project.json"));

/**
 * The files this machine has a backup of: the host file, and the project file when the machine declares a project.
 * @param view the Settings page's view, which lists the machine's files and their refusals
 */
export const backupFiles = (view: SettingsView): readonly EditFile[] => (isProjectDeclared(view) ? ["host.json", "project.json"] : ["host.json"]);

/**
 * Restore the backup of a host file at any time, as `ui.html` offers: one button for each file, which swaps the file with its backup. The banner straight after a save has its own
 * "Restore previous"; this is the way back when that banner is long gone. What it came to is the page's restored or refused banner.
 * @param props the restore buttons' inputs
 * @param props.view the Settings page's view, which lists the machine's files and their refusals
 * @param props.busy true while a save or a restore runs, which disables the buttons
 * @param props.onRestore called with the file whose backup the person chose to restore
 */
export function RestoreBackups({ view, busy, onRestore }: RestoreBackupsProps) {
  return (
    <div className="settings-restores">
      {backupFiles(view).map((file) => (
        <button key={file} type="button" className="ghost" disabled={busy} onClick={() => onRestore(file)}>Restore the backup of {file}</button>
      ))}
    </div>
  );
}
