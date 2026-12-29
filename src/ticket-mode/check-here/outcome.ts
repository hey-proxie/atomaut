/** The outcome a run of a check for another ticket ends on (HEY-580). PURE. */
// @ts-check
import type { HereOutcome } from "./check-here.types.ts";

/** The longest reason the outcome may give. */
export const HERE_REASON_CHARS = 300;

const KINDS: readonly unknown[] = ["passed", "failed", "not-run"] satisfies readonly HereOutcome["kind"][];

/** Whether `kind` is one the run may end on. */
const isKind = (kind: unknown): kind is HereOutcome["kind"] => KINDS.includes(kind);

/** Whether `commands` is a list of texts. */
const isCommandList = (commands: unknown): commands is string[] => Array.isArray(commands) && commands.every((command) => typeof command === "string");

/**
 * The outcome read from its parsed file, or why it is not one. A `needs-human` is not one: nobody answers this run.
 * @param outcome the outcome as the run wrote it, parsed
 */
export function hereOutcomeOf(outcome: Readonly<Record<string, unknown>>): HereOutcome | string {
  const { kind, reason, commands } = outcome;
  if (!isKind(kind)) return `a check run for another ticket ends on "passed", "failed" or "not-run" (with the reason), not ${JSON.stringify(kind)}`;
  if (typeof reason !== "string" || reason.trim() === "") return `its ${kind} outcome gives no reason`;
  if (reason.trim().includes("\n") || reason.trim().length > HERE_REASON_CHARS) return `its reason is one line of at most ${HERE_REASON_CHARS} characters`;
  if (!isCommandList(commands)) return "its outcome lists no `commands`: each command it ran for the check, as it was run, exactly";
  return { kind, reason: reason.trim(), commands };
}
