import type { ReactNode } from "react";

import type { EditFile, PluginsAnswer, SettingsView } from "../api/types.ts";
import type { Editing } from "../settings/host-file/HostFileSection.types.ts";
import type { useChangeFlows, usePluginsReads } from "./PluginsPage.tsx";
import type { Tab } from "./PluginTabs.types.ts";
import type { Changes } from "./use-changes.types.ts";
/** The tab, the concern whose card is open, and the setters of both. */
export type PluginsViews = Readonly<{ tab: Tab; setTab: (tab: Tab) => void; open: string | null; setOpen: (concern: string | null) => void }>;

/** The props of the page once the plugins are read: the answer, the states, the changes, the editing and the actions. */
export type LoadedProps = Readonly<{ answer: PluginsAnswer; unknown: boolean; view: SettingsView | null; viewWords: string; changes: Changes; editing: Omit<Editing, "remote">; onRetry: () => void; onReadAgain: () => void; flowBanner: ReactNode } & PluginsViews>;

/** The props of the screen: the reads, the flows of the changes and the host file, and the tabs. */
export type PluginsScreenProps = Readonly<{ reads: PluginsReads; flows: PluginsFlows; tabs: PluginsViews }>;

/** The props of the dialogs: the reads and the flows they are drawn from. */
export type PluginsDialogsProps = Readonly<{ reads: PluginsReads; flows: PluginsFlows }>;

/** The props of the page's notes: the plugins answer whose notes are drawn. */
export type LoadedNotesProps = Readonly<{ answer: PluginsAnswer }>;

/** The props of the Integrations tab: the answer, the open concern, and the action that opens a concern's card. */
export type IntegrationsProps = Readonly<{ answer: PluginsAnswer; open: string | null; onOpen: (concern: string | null) => void }>;

/** A step with no input and no result, such as a retry or a clear. */
export type PlainAction = () => void;

/** An action on one host file. */
export type FileAction = (file: EditFile) => void;

/** The queue the shell polls, as far as its state says whether the instance can be reached. */
export type ShellQueue = { state: string };

/** What the page reads: the plugins, the settings and the client, as `usePluginsReads` returns them. */
export type PluginsReads = ReturnType<typeof usePluginsReads>;

/** What the page holds of the changes and the host file, as `useChangeFlows` returns them. */
export type PluginsFlows = ReturnType<typeof useChangeFlows>;
