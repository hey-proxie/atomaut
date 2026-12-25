// @ts-check
/**
 * One row per setting of the host file this version does not know (HEY-399). The board and the commands ignore it; here it is said. A newer installed version that knows the name
 * is a roll-back, which warns, and so is a file of a newer format, whether or not that version's folder is still there; a name none knows is mistyped, which fails.
 */
import { knownHostFile, knowsName } from "../../../ticket-mode/settings/unknown-settings.ts";
import { FORMAT_VERSION } from "../../migration/host-format.ts";
import type { InstalledSettings } from "../../tool-copy/version-settings.ts";
import type { DoctorDeps } from "../doctor-deps.ts";
import { type Check, failed, warned } from "./check-row.ts";
import { hostText } from "./host-file-rows.ts";
import { formatInFile } from "./host-format-rows.ts";

/**
 * The rows of the unknown settings; none for a file that has none, or cannot be read or parsed, which the `host file` row says.
 * @param deps the doctor's readings
 */
export async function unknownSettingChecks(deps: DoctorDeps): Promise<Check[]> {
  const names = unknownNames(deps);
  if (names.length === 0) return [];
  const newer = (await deps.newerVersions?.()) ?? [];
  const newerFormat = (formatInFile(deps) ?? 0) > FORMAT_VERSION;
  return names.map((name) => rowOf(name, newer, newerFormat));
}

function unknownNames(deps: DoctorDeps): readonly string[] {
  try {
    return knownHostFile(JSON.parse(hostText(deps) ?? "null"), deps.agentOrgPlugins.catalog()).unknown;
  } catch {
    return [];
  }
}

function rowOf(name: string, newer: readonly InstalledSettings[], newerFormat: boolean): Check {
  const knower = newer.find(({ settings }) => settings !== null && knowsName(settings, name));
  if (knower === undefined && newerFormat) {
    return warned(`host setting ${name}`, `the host file was written by a newer version, and this version ignores ${name}`, `update again, or remove ${name} from host.json`);
  }
  if (knower === undefined) {
    return failed(`host setting ${name}`, `neither this version nor a newer installed one knows ${name}, so it is ignored`, `correct its name, or remove ${name} from host.json`);
  }
  return warned(`host setting ${name}`, `${name} is a setting of ${knower.version}, and this version ignores it`, `update to ${knower.version} again, or remove ${name} from host.json`);
}
