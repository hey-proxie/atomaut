import type { SettingsPage as Section } from "../../../src/ticket-mode/settings-view/settings-view.types.ts";
import type { SettingsView, ViewConnection } from "../api/types.ts";
import type { usePoll } from "../api/use-poll.ts";
import type { Editing } from "./host-file/HostFileSection.types.ts";
import type { DraftState } from "./host-file/use-drafts.types.ts";
import type { HostFile } from "./host-file/use-host-file.types.ts";
import type { editableRows } from "./settings-model.ts";

/** The settings read the page draws: its data, state and refresh. */
export type SettingsRead = ReturnType<typeof usePoll<SettingsView>>;

/** The rows a person may edit in place, as the page holds them. */
export type EditableRows = ReturnType<typeof editableRows>;

/** The props of a page of the split: the section it shows. */
export type SettingsPageProps = Readonly<{ section: Section }>;

/** The props of the page's content with everything it reads and holds. */
export type SettingsContentOfProps = Readonly<{ section: Section; connection: ViewConnection | null; local: boolean; read: SettingsRead; view: SettingsView | null; state: DraftState; rows: EditableRows; flow: HostFile; busy: boolean }>;

/** The inputs of what the host file's keys show and how they are typed. */
export type EditingOfInputs = Readonly<{ connection: ViewConnection | null; local: boolean; staging: HostFile["staging"]; state: DraftState }>;

/** The props of the page's body: its header, the failure of the read, and its sections. */
export type SettingsBodyProps = Readonly<{ section: Section; connection: ViewConnection | null; read: SettingsRead; view: SettingsView | null; flow: HostFile; busy: boolean; editing: Editing; local: boolean }>;

/** The props of the sections of the page once the settings are read. */
export type SettingsSectionsProps = Readonly<{ section: Section; view: SettingsView; flow: HostFile; busy: boolean; editing: Editing; local: boolean; onRestore: () => void }>;

/** The props of the banners that say how the last action went. */
export type SettingsBannersProps = Readonly<{ view: SettingsView; flow: HostFile; busy: boolean; onRestore: () => void }>;
