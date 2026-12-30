/**
 * The arguments of a promote: the flag, the row it names, and the refusal of every argument a promotion does not take.
 */
import { READY_LABEL } from "../../../claims/claim-labels.ts";
import { flagValue } from "../../../lib/cli-flags.ts";
import { BACKLOG_LABEL } from "../../../project/project-vocabulary.ts";

/** #2111: the one flag that makes this invocation a PROMOTE rather than a FILE. */
export const PROMOTE_FLAG = "--promote=";

/**
 * The row this invocation promotes, or `null` when `--promote=` is empty or names something that is not a positive integer. It is read through `flagValue`, the shared extractor, rather than a copy of its lines.
 * `null` covers both "absent" and "malformed": `main` routes on the flag's presence, so by the time this is asked `null` can only mean the value is unusable.
 * @param argv the command's arguments
 * @returns the row number, or `null`
 */
export function promoteFromArgv(argv: string[]): number | null {
  const value = (flagValue(argv, "promote") ?? "").trim();
  return /^[1-9]\d*$/.test(value) ? Number(value) : null;
}

/**
 * Every argument but `--promote=` and `--session=` is refused. A promotion files nothing, so a `--title`, `--body`, `--label` or `--milestone` beside it means a caller who thinks they are filing. `refuseUnknownFlags` cannot catch these, because this command knows them on its other path, and a flag silently ignored is the defect that check exists to end.
 * `--session=<name>` is the one exception: it is accepted and echoed in the success line, because every other act in this org names its session.
 * @param argv the command's arguments
 * @returns the refusal, or `null` when only the allowed arguments are given
 */
export function promoteArgvRefusal(argv: string[]): string | null {
  const stray = argv.filter((a) => !a.startsWith(PROMOTE_FLAG) && !a.startsWith("--session="));
  if (stray.length === 0) return null;
  return `row-file: REFUSING to promote -- \`${PROMOTE_FLAG}<n>\` takes no argument but \`--session=<name>\`, `
    + `and ${stray.length} other(s) were given: ${stray.join(", ")}. A promotion FILES NOTHING: it adds `
    + `\`${READY_LABEL}\`, removes \`${BACKLOG_LABEL}\` and moves the Status of a row that already exists. `
    + "Nothing was changed.";
}
