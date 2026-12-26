/**
 * The `host file format` row (HEY-399): the number the host file has beside the one this version writes. A higher one is a roll-back, which warns, since the commands and the board read it all the same.
 */
import { FORMAT_VERSION, formatOf } from "../../migration/host-format.ts";
import type { DoctorDependencies } from "../doctor-dependencies.types.ts";
import { failed, ok, warned } from "./check-row.ts";
import type { Check } from "./check-row.types.ts";
import { hostText } from "./host-file-rows.ts";

const NAME = "host file format";

/**
 * The format row; none for a file that cannot be read or parsed.
 * @param dependencies the doctor's readings
 */
export function hostFormatChecks(dependencies: DoctorDependencies): Check[] {
  const format = formatInFile(dependencies);
  if (format === undefined) return [];
  if (format === false) return [failed(NAME, "formatVersion is not a whole number of 1 or more, so no migration runs on the file", "set formatVersion in host.json to the number its shape has, or remove it")];
  if (format > FORMAT_VERSION) return [warned(NAME, `written by a newer version (format ${format}, this version knows ${FORMAT_VERSION})`, "update again")];
  return [ok(NAME, format === FORMAT_VERSION ? `format ${format}` : `format ${format}: the next update moves it to ${FORMAT_VERSION}`)];
}

/**
 * The format number of the host file: false for a value that is none, and undefined for a file that cannot be read or parsed, which the `host file` row says.
 * @param dependencies the doctor's readings
 */
export function formatInFile(dependencies: DoctorDependencies): number | false | undefined {
  try {
    const text = hostText(dependencies);
    return text === null ? undefined : (formatOf(JSON.parse(text)) ?? false);
  } catch {
    return undefined;
  }
}
