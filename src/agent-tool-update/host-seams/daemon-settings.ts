/** The Codex daemon's settings file, where its own update loop is switched off. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { DaemonSettings, DaemonSettingsOff } from "./daemon-settings.types.ts";

/**
 * What switching the daemon's own update loop off would do, as words, without doing it.
 * @param daemonState the daemon's state directory
 */
export function daemonPinReading(daemonState: string): string {
  const file = join(daemonState, "settings.json");
  const settings = readDaemonSettings(file);
  if (settings.updater?.autoUpdateEnabled === false) return `already off (${file})`;
  return `ON (${existsSync(file) ? file : `${file} is missing, which is the default`}); a run switches it off`;
}

/**
 * Switches the daemon's own update loop off, unless it is off already, and returns what it did, as words.
 * @param daemonState the daemon's state directory
 */
export function pinDaemonOff(daemonState: string): string {
  const file = join(daemonState, "settings.json");
  const settings = readDaemonSettings(file);
  if (settings.updater?.autoUpdateEnabled === false) return `already off (${file})`;
  writeDaemonSettingsOff({ daemonState, file, settings });
  return `switched off (${file}, \`updater.autoUpdateEnabled=false\`; the running loop honouring it without a restart is NOT measured)`;
}

/**
 * Writes the daemon's settings file back with `updater.autoUpdateEnabled` false, through a temporary file renamed over it.
 * @param options the settings to write
 * @param options.daemonState the daemon's state directory
 * @param options.file the daemon's settings file
 * @param options.settings the settings as they are now
 */
function writeDaemonSettingsOff({ daemonState, file, settings }: DaemonSettingsOff): void {
  mkdirSync(daemonState, { recursive: true });
  const temporary = `${file}.agent-tool-update`;
  writeFileSync(temporary, `${JSON.stringify({ ...settings, updater: { ...settings.updater, autoUpdateEnabled: false } }, null, 2)}\n`);
  renameSync(temporary, file);
}

/**
 * The daemon's settings file as an object, `{}` when it is missing. Throws when the file is not a JSON object.
 * @param file the daemon's settings file
 */
function readDaemonSettings(file: string): DaemonSettings {
  if (!existsSync(file)) return {};
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${file} is not a JSON object`);
  return parsed;
}
