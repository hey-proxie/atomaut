/**
 * The first line of a test's error, as a calibration keeps it for a test it sets aside, and what such a line names of the host. Secrets, email addresses and every word that holds a path are taken out.
 * A path that names a need of the host leaves the need's name behind. PURE but for the secret list's file.
 */
import { stripVTControlCharacters } from "node:util";

import { EMAIL_ADDRESS, redact } from "../../capture/redact.ts";
import type { Need, ReportedError } from "./scoring.types.ts";

const PATH = /\S*[/\\]\S*/g;
const MOST = 300;
const NAMED: readonly (readonly [Need, RegExp])[] = [["cgroup", /cgroup|systemd/i], ["suite-slots", /suite[ -]?slot/i], ["herdr", /herdr/i]];

/** The need of the host that `text` names, or undefined. */
export const needOf = (text: string): Need | undefined => NAMED.find(([, words]) => words.test(text))?.[0];

/** The line kept of the first of the `errors` a report lists, or undefined when it says nothing. */
export function errorLine(errors: unknown): string | undefined {
  const [first] = Array.isArray(errors) ? errors as readonly (ReportedError | null)[] : [];
  const message = typeof first?.message === "string" ? stripVTControlCharacters(first.message) : "";
  const line = message.split("\n").find((each) => each.trim() !== "");
  return line === undefined ? undefined : redact(line.trim(), [EMAIL_ADDRESS]).text.replaceAll(PATH, (path) => standFor(path)).slice(0, MOST);
}

/** What stands for the `path` taken out of a line. */
function standFor(path: string): string {
  const need = needOf(path);
  return need === undefined ? "<path>" : `<${need} path>`;
}
