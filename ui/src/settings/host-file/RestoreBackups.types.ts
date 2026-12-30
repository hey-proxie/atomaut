import type { EditFile, SettingsView } from "../../api/types.ts";

/** The props of the restore buttons: the view they are drawn from, whether a save or restore runs, and what a click does. */
export type RestoreBackupsProps = Readonly<{ view: SettingsView; busy: boolean; onRestore: (file: EditFile) => void }>;
