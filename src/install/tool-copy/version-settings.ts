// @ts-check
/**
 * What another installed version knows of the host file (HEY-399), read from its folder with no program started: its schema's rows, its plugins' manifests and, when it names them,
 * the parts of `tickets.monitoring`. `doctor` asks a newer version, and `config` the version of a live run.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { compareReleaseTags, isReleaseTag } from "../../lib/release-tag.ts";
import { knownTreeOf } from "../../ticket-mode/settings/unknown-settings.ts";
import type { KnownTree } from "../../ticket-mode/settings/unknown-settings.types.ts";
import { versionFolder, versionsDirectory } from "./tool-versions.ts";

/** How a version's folder is read. */
export type VersionFiles = Readonly<{ load: (path: string) => Promise<Record<string, unknown>>; list: (path: string) => readonly string[]; text: (path: string) => string | null }>;

const DISK: VersionFiles = {
  load: (path) => import(pathToFileURL(path).href) as Promise<Record<string, unknown>>,
  list: (path) => (existsSync(path) ? readdirSync(path) : []),
  text: (path) => (existsSync(path) ? readFileSync(path, "utf8") : null),
};

type Row = Readonly<{ key: string; file: string; also?: readonly string[] }>;

const keysOfRows = (rows: readonly Row[]): string[] => rows.filter(({ file }) => file === "host.json").flatMap(({ key, also }) => [key, ...(also ?? [])]);

/** An installed version and what it knows. */
export type InstalledSettings = Readonly<{ version: string; settings: KnownTree | null }>;

/**
 * The release versions under `<tool>/versions` newer than `running`, newest first, each with what it knows. None when `running` is not a release.
 * @param tool the tool's install directory
 * @param running the version this process runs
 * @param files how the folders are read
 */
export async function newerVersionSettings(tool: string, running: string | null, files: VersionFiles = DISK): Promise<readonly InstalledSettings[]> {
  if (running === null || !isReleaseTag(running)) return [];
  const newer = files.list(versionsDirectory(tool)).filter((name) => isReleaseTag(name) && compareReleaseTags(name, running) > 0).toSorted(compareReleaseTags).toReversed();
  return Promise.all(newer.map(async (version) => ({ version, settings: await versionSettingsOf(versionFolder(tool, version), files) })));
}

/**
 * What the version in `root` knows, or null when it cannot be read: a version from before the schema was one, or a folder that is gone.
 * @param root the version's folder
 * @param files how the folder is read
 */
export async function versionSettingsOf(root: string, files: VersionFiles = DISK): Promise<KnownTree | null> {
  try {
    const { SCHEMA } = await files.load(join(root, "src", "ticket-mode", "config-schema", "config-schema.ts"));
    return knownTreeOf([...keysOfRows(SCHEMA as readonly Row[]), ...pluginKeys(root, files), ...(await monitoringKeys(root, files))]);
  } catch {
    return null;
  }
}

function pluginKeys(root: string, files: VersionFiles): string[] {
  return files.list(join(root, "plugins")).flatMap((name) => {
    const text = files.text(join(root, "plugins", name, "package.json"));
    const manifest = text === null ? {} : (JSON.parse(text) as { agentOrg?: { settings?: Record<string, Row> } });
    return keysOfRows(Object.values(manifest.agentOrg?.settings ?? {}));
  });
}

/** The parts of `tickets.monitoring` the version in `root` names, read with `files`. A version that names none holds the block whole, so every name inside it counts as known. */
async function monitoringKeys(root: string, files: VersionFiles): Promise<string[]> {
  try {
    const { KEYS } = await files.load(join(root, "src", "ticket-mode", "settings", "monitoring-settings.ts"));
    return ((KEYS ?? []) as readonly string[]).map((key) => `tickets.monitoring.${key}`);
  } catch {
    return [];
  }
}
