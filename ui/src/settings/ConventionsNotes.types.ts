import type { SettingsView } from "../api/types.ts";

/** The props of the Conventions plugin's notes: the settings view they are read from. */
export type ConventionsNotesProps = Readonly<{ view: SettingsView }>;
