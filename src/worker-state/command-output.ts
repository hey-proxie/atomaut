/**
 * What the command prints, and the exit code it gives, for a refusal, a failure, and a declaration written.
 */
import { thrownFields } from "../lib/thrown.ts";
import type { DeclaredOutputArguments } from "./command-output.types.ts";
import type { Refusal } from "./index.types.ts";

export function refusedOutcome(refused: Refusal): number {
  process.stderr.write(`REFUSED ${refused.refused}: ${refused.why}\n`);
  return refused.refused === "unreadable-row" ? 2 : 1;
}

export function failureLine(error: unknown): string {
  return String(thrownFields(error).stderr ?? thrownFields(error).message ?? error).split("\n", 1)[0];
}

export function declaredOutput({ declaration, written, lines, path }: DeclaredOutputArguments): string {
  return `${[`DECLARED ${declaration.session}: ${declaration.state}${declaration.pr ? ` #${declaration.pr.number}` : ""}${written.row ? ` ${written.repo === undefined ? "" : written.repo}#${written.row}` : ""}`,
    ...lines, `wrote ${path}`].join("\n")}\n`;
}
