import type { Concern } from "./concerns.ts";
import type { Catalog } from "./manifest.types.ts";
/**
 * What reading a package costs the registry: the directory listing and a file's text, so a test reads a fixture without a disk. A path that is not there is `[]` or `null`: that is
 * "no plugin here". A path that is there and cannot be read THROWS, and the registry refuses it by name: an unreadable plugin is never taken for an absent one.
 */
export type PackageFiles = Readonly<{ directories(path: string): readonly string[]; text(path: string): string | null; isFile(path: string): boolean }>;

/** Where a manifest's settings are configured: the `concern`, the `keyPrefix` of each key, the `file`, and all it `declared`. */
export type SettingsPlace = Readonly<{ concern: Concern; keyPrefix: string; file: string; declared: Record<string, unknown> }>;


/** The options of building the catalog: the root of the tool checkout and the package files it reads. */
export type CatalogOptions = Readonly<{ root?: string; files?: PackageFiles }>;

/** A plugin folder as read: its manifest, the folder's path and its name, and the files it is read from. */
export type PluginManifestInput = { manifest: Record<string, unknown>; dir: string; directory: string; files: PackageFiles };

/** A refusal that says why a plugin's declared name is not taken. */
export type NameRefusal = { why: string };

/** Whether a manifest's declared entry file exists. */
export type EntryExists = (entry: string) => boolean;

/** What a plugin's tooling declares, as read: its servers, connectors and skills, and its writer. */
export type ToolingInputs = { mcpServers: string[]; connectors: string[]; skills: string[]; connectorServers: string[] | undefined; writer: unknown; concern: Concern };

/** The writer tools a plugin declares, each as read. */
export type WriterTools = { createTool: unknown; attachTools: unknown; filingTools: unknown };

/** The catalog this checkout reads once per process, held until it is first asked for. */
export type DefaultCatalogCache = { catalog: Catalog | null };
