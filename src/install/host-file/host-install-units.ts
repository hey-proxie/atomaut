/**
 * The host file the installed `host:install` services name (HEY-383). Each carries its own `ATOMAUT_HOST`, and a host that was never onboarded and runs no instance records it nowhere else.
 * It imports nothing that reads the project configuration, as `install/paths.ts` requires. So it does not know the project's unit prefix, which is declared in the file it is looking for: a unit is one of ours by what follows the prefix.
 */
import { readdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import { UNIT_MODES } from "../../host-units/unit-asks.ts";
import { hostVariableAsRun } from "../../host-units/unit-drift/host-variable-as-run.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { ReadOrNull } from "../paths.types.ts";

const TEMPLATE_SUFFIX = ".in";
const SHIPPED_SERVICES = Object.keys(UNIT_MODES).filter((template) => template.endsWith(`.service${TEMPLATE_SUFFIX}`)).map((template) => template.slice(0, -TEMPLATE_SUFFIX.length));

/**
 * The host file the shipped services installed under `home` name, or null. They must all name one file: services that differ may serve different projects, and picking one of them would be a guess.
 * @param home the home folder whose systemd user units are read
 * @param read the reader for a unit and its drop-ins, which returns null for a file that cannot be read
 */
export function hostInstallHostFile(home: string, read: ReadOrNull): string | null {
  const directory = join(home, ".config", "systemd", "user");
  const [only = null, ...others] = hostFilesOf(namesIn(directory).filter(isShippedService), directory, read);
  return others.length === 0 ? only : null;
}

/** Whether `name` is a shipped service behind a project's prefix, which is never empty. */
const isShippedService = (name: string): boolean => SHIPPED_SERVICES.some((service) => name.length > service.length && name.endsWith(service));

/**
 * The distinct absolute paths that `services` of `directory` are started with, as `read` reads them.
 * @param services the unit names, each in `directory`
 * @param directory the folder the units are in
 * @param read the reader for a unit and its drop-ins
 */
function hostFilesOf(services: readonly string[], directory: string, read: ReadOrNull): Set<string> {
  const named = services.map((service) => hostFileOf(join(directory, service), read));
  return new Set(named.filter((path): path is string => path !== null && isAbsolute(path)));
}

/** `ATOMAUT_HOST` as systemd would start the unit at `unit`: its own lines, then its drop-ins' in name order, each through `read`. */
function hostFileOf(unit: string, read: ReadOrNull): string | null {
  const text = read(unit);
  if (text === null) return null;
  const dropIns = namesIn(`${unit}.d`).filter((name) => name.endsWith(".conf")).toSorted(compareCodeUnits);
  return hostVariableAsRun([text, ...dropIns.flatMap((name) => read(join(`${unit}.d`, name)) ?? [])]);
}

/**
 * The names in the folder `directory`, or none when it is absent or cannot be listed.
 * @param directory the folder to list
 */
function namesIn(directory: string): string[] {
  try {
    return readdirSync(directory);
  } catch {
    return [];
  }
}
