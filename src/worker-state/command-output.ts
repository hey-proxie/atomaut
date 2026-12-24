/**
 * What the command prints, and the exit code it gives, for a refusal, a failure, and a declaration written.
 */
import type { Declaration, Refusal } from "./declaration-shapes.ts";

export function refusedOutcome(refused: Refusal): number {
  process.stderr.write(`REFUSED ${refused.refused}: ${refused.why}\n`);
  return refused.refused === "unreadable-row" ? 2 : 1;
}

export function failureLine(err: any): string {
  return String(err?.stderr ?? err?.message ?? err).split("\n")[0];
}

export function declaredOutput({ declaration, written, lines, path }: { declaration: Declaration; written: Declaration; lines: string[]; path: string; }): string {
  return `${[`DECLARED ${declaration.session}: ${declaration.state}${declaration.pr ? ` #${declaration.pr.number}` : ""}${written.row ? ` ${written.repo === undefined ? "" : written.repo}#${written.row}` : ""}`,
    ...lines, `wrote ${path}`].join("\n")}\n`;
}
