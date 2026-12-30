import type { SettingsPage } from "../../../../src/ticket-mode/settings-view/settings-view.types.ts";
import type { EditFile, SettingsView } from "../../api/types.ts";
import type { Drafts, RowGroup, Staged } from "../settings-model.types.ts";

/** What the rows of the page need to draw and to stage a change on. */
export type Editing = Readonly<{
  drafts: Drafts;
  staged: readonly Staged[];
  problems: Readonly<Record<string, string>>;
  type: (id: string, text: string) => void;
  /** Null for a local instance. For a remote one, the sentence that its files are changed on that machine: every input is then read-only. */
  remote: string | null;
}>;

/** Sets the words typed in the search box. */
export type SetQuery = (query: string) => void;

/** Sets whether settings at their defaults are shown. */
export type SetShowDefaults = (isShown: boolean) => void;

/** The search box and the switch for settings at their defaults: the words typed, and whether the defaults show. */
export type HostFileSearch = Readonly<{ query: string; setQuery: SetQuery; showDefaults: boolean; setShowDefaults: SetShowDefaults }>;

/** The props of the host file section: its rows on one page of the split. */
export type HostFileSectionProps = Readonly<{ view: SettingsView; page: SettingsPage; editing: Editing }>;

/** The props of the heading of the host file: its title, its search and the status of the search. */
export type HostFileHeadingProps = Readonly<{ view: SettingsView; page: SettingsPage; editing: Editing; search: HostFileSearch }>;

/** The props of the project file's groups, drawn under their own heading. */
export type RowGroupsProps = Readonly<{ groups: readonly RowGroup[]; editing: Editing }>;

/** The props of a file's heading: its title, the file, and the sentence under it. */
export type FileHeadingProps = Readonly<{ title: string; file: EditFile; words: string | null }>;

/** The props of one group's section: the group, and the rows staged on it. */
export type GroupSectionProps = Readonly<{ section: RowGroup; editing: Editing; stagedIds: Set<string> }>;

/** The props of the search row: the search box and the switch for settings at their defaults. */
export type SearchRowProps = Readonly<{ query: string; setQuery: SetQuery; showDefaults: boolean; setShowDefaults: SetShowDefaults }>;

/** The search box: the query it shows, and the setter it calls as the query changes. */
export type SearchBoxProps = Readonly<{ query: string; setQuery: SetQuery }>;

/** The props of the switch for settings at their defaults. */
export type DefaultsToggleProps = Readonly<{ showDefaults: boolean; setShowDefaults: SetShowDefaults }>;
