import type { Concern } from "./concerns.ts";
/**
 * What reading a package costs the registry: the directory listing and a file's text, so a test reads a fixture without a disk. A path that is not there is `[]` or `null`: that is
 * "no plugin here". A path that is there and cannot be read THROWS, and the registry refuses it by name: an unreadable plugin is never taken for an absent one.
 */
export type PackageFiles = Readonly<{ directories(path: string): readonly string[]; text(path: string): string | null; isFile(path: string): boolean }>;

/** Where a manifest's settings are configured: the `concern`, the `keyPrefix` of each key, the `file`, and all it `declared`. */
export type SettingsPlace = Readonly<{ concern: Concern; keyPrefix: string; file: string; declared: Record<string, unknown> }>;
