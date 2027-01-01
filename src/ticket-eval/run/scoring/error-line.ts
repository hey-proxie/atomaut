/**
 * The first line of a test's error, as a calibration keeps it for a test it sets aside. Secrets, addresses and every word that holds a path are taken out, so what is kept says what went wrong and
 * nothing of the host. PURE but for the secret list's file.
 */
import { stripVTControlCharacters } from "node:util";

import { EMAIL_ADDRESS, redact } from "../../capture/redact.ts";
import type { ReportedError } from "./scoring.types.ts";

const PATH = /\S*[/\\]\S*/g;
const MOST = 300;

/** The line kept of the first of the `errors` a report lists, or undefined when it says nothing. */
export function errorLine(errors: unknown): string | undefined {
  const [first] = Array.isArray(errors) ? errors as readonly (ReportedError | null)[] : [];
  const message = typeof first?.message === "string" ? stripVTControlCharacters(first.message) : "";
  const line = message.split("\n").find((each) => each.trim() !== "");
  return line === undefined ? undefined : redact(line.trim(), [EMAIL_ADDRESS]).text.replaceAll(PATH, "<path>").slice(0, MOST);
}
