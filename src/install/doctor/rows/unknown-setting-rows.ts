// @ts-check
/**
 * One row per setting of the host file this version does not know (HEY-399). The board and the commands ignore it; here it is said. A newer installed version that knows the name
 * is a roll-back, which warns, and so is a file of a newer format, whether or not that version's folder is still there; a name none knows is mistyped, which fails.
 */
import { knownHostFile, knowsName } from "../../../ticket-mode/settings/unknown-settings.ts";
import { FORMAT_VERSION } from "../../migration/host-format.ts";
import type { InstalledSettings } from "../../tool-copy/version-settings.types.ts";
import type { DoctorDependencies } from "../doctor-dependencies.types.ts";
import { failed, warned } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import { hostText } from "./host-file-rows.ts";
import { formatInFile } from "./host-format-rows.ts";
import type { UnnamedSettingRow } from "./unknown-setting-rows.types.ts";

/**
 * The rows of the unknown settings; none for a file that has none, or cannot be read or parsed, which the `host file` row says.
 * @param dependencies the doctor's readings
 */
export async function unknownSettingChecks(dependencies: DoctorDependencies): Promise<Check[]> {
  const names = unknownNames(dependencies);
  if (names.length === 0) return [];
  const newer = (await dependencies.newerVersions?.()) ?? [];
  const format = formatInFile(dependencies);
  const isNewerFormat = typeof format === "number" && format > FORMAT_VERSION;
  const unnamed = isNewerFormat ? ofNewerFile : mistyped;
  return names.map((name) => rowOf(name, newer, unnamed));
}

function unknownNames(dependencies: DoctorDependencies): readonly string[] {
  try {
    return knownHostFile(JSON.parse(hostText(dependencies) ?? "null"), dependencies.agentOrgPlugins.catalog()).unknown;
  } catch {
    return [];
  }
}

/** The row of the setting `name`: of the version in `newer` that knows it, or what `unnamed` says of a name none does. */
function rowOf(name: string, newer: readonly InstalledSettings[], unnamed: UnnamedSettingRow): Check {
  const knower = newer.find(({ settings }) => settings !== null && knowsName(settings, name));
  if (knower === undefined) return unnamed(name);
  return warned(`host setting ${name}`, `${name} is a setting of ${knower.version}, and this version ignores it`, `update to ${knower.version} again, or remove ${name} from host.json`);
}

const mistyped = (name: string): Check => failed(`host setting ${name}`, `neither this version nor a newer installed one knows ${name}, so it is ignored`, `correct its name, or remove ${name} from host.json`);

const ofNewerFile = (name: string): Check => warned(`host setting ${name}`, `the host file was written by a newer version, and this version ignores ${name}`, `update again, or remove ${name} from host.json`);
