import type { KnownTree } from "../../ticket-mode/settings/unknown-settings.types.ts";

/** How a version's folder is read. */
export type VersionFiles = Readonly<{ load: (path: string) => Promise<Record<string, unknown>>; list: (path: string) => readonly string[]; text: (path: string) => string | null }>;

/** One row of a settings schema: the key it names, the file that holds it, and the other names it answers to. */
export type Row = Readonly<{ key: string; file: string; also?: readonly string[] }>;

/** The part of a plugin's `package.json` that names its settings. */
export type PluginManifest = { agentOrg?: { settings?: Record<string, Row> } };

/** An installed version and what it knows. */
export type InstalledSettings = Readonly<{ version: string; settings: KnownTree | null }>;

/** What a test folder for one version is named, and the plugin key its plugin declares. */
export type VersionFolderOptions = Readonly<{ tool: string; name: string; pluginKey?: string }>;
