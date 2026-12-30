/**
 * The row-body checks on what a row waits for: a `Waiting-for:` line the gate cannot read, and the `blocked-by` edges a filing names, with the blocker read from the tracker.
 */
import { parseWaits } from "../../holds/wait-condition.ts";
import { rows } from "../../plugins/rows.ts";
import { ANSWER_PREFIX } from "../../project/project-vocabulary.ts";
import { umbrellaEdge } from "../../wait-condition/umbrella-edge.ts";
import type { defaultRun } from "../issue-body-and-region-checks.ts";
import type { BlockerEdge, BlockerRead, BlockerRow } from "./waiting-and-blocked-by-checks.types.ts";

/**
 * A `Waiting-for:` line the gate cannot read is refused where it is written, since no gate acts on an unreadable wait and the row would stand on it for ever.
 * The reader is `wait-condition.ts`'s own, so this cannot drift from what the gate reads. `manual` is a readable wait.
 * @param body the row's body
 */
export function unreadableWaitReason(body: string): string | null {
  const unreadable = parseWaits(body).filter((wait) => wait.state === "unreadable");
  if (unreadable.length === 0) return null;
  const quoted = unreadable.map((wait) => `\`Waiting-for: ${wait.text}\``).join(", ");
  return `row-file: REFUSING to file -- ${quoted} is outside the grammar the gate reads, so nothing would ever lift this wait: the row would stand on a sentence for ever `
    + "(#4090 was parked ten hours on one after its condition was true). Write the condition as one of `closed #n`, `merged #n`, `labelled|unlabelled <label> #n`, "
    + "`published <pkg>@<dist-tag>`, `<pkg> latest = next`, `tagged <tag>`, or `manual` (a wait no field can express, counted). "
    + `A wait on a SESSION's act is not a \`Waiting-for:\` line: put the \`${ANSWER_PREFIX}<session>\` label on the row, and removing it IS the answer. Nothing was filed.`;
}

/**
 * A native `blocked-by` clears only when the blocker closes, all of its done-whens, so an edge onto a row with several done-whens must say which one it waits for, or the filing must wait on a condition instead.
 * `null` means proceed. A blocker that cannot be read, or is already closed, is not refused: that is an unknown, and a closed row holds nothing.
 * @param body the filing row's body, the holder of the `blocked-by` edge
 * @param argv the filing command's arguments, whose `--blocked-by` numbers are read
 * @param deps the reads, injectable; absent, the real ones
 * @param deps.read reads a blocker's state and body from the tracker, or null when it cannot
 */
export function blockedByRefusal(body: string, argv: string[], { read }: BlockerRead): string | null {
  for (const number of blockedByNumbers(argv)) {
    const edge = umbrellaEdgeOnto({ number, blocker: read(number) }, body);
    if (edge) return unnamedDoneWhenRefusal(number, edge.doneWhens);
  }
  return null;
}

function umbrellaEdgeOnto({ number, blocker }: BlockerEdge, body: string) {
  return blocker && String(blocker.state).toUpperCase() === "OPEN" ? umbrellaEdge({ holderBody: body, blocker: { number, body: blocker.body } }) : null;
}

function unnamedDoneWhenRefusal(number: number, doneWhens: number): string {
  return `row-file: REFUSING to file -- \`--blocked-by=${number}\` names a row of ${doneWhens} done-whens and does not say which one this row waits for, so it holds `
    + `until ALL ${doneWhens} are done. Either name it with a line \`Waits-on-done-when: ${number}.<k>\` (k is 1 to ${doneWhens}) in the body, or wait on the CONDITION `
    + "with a `Waiting-for:` line the gate reads (`published <pkg>@<dist-tag>`, `<pkg> latest = next`, `tagged <tag>`, `closed #n`, `merged #n`).";
}

/**
 * THE ROW NUMBERS A FILING NAMES AS BLOCKERS: `--blocked-by=3778,12`, `--blocked-by #3778`, repeated or not. A reference of another form (a URL, `owner/repo#n`) is not read:
 * its done-whens are not this repository's to count, and an unread edge is not an umbrella one.
 * @param argv the filing command's arguments
 */
export function blockedByNumbers(argv: string[]): number[] {
  const values = argv.flatMap((argument, argumentIndex) => {
    if (argument.startsWith("--blocked-by=")) return [argument.slice("--blocked-by=".length)];
    return argument === "--blocked-by" && argv[argumentIndex + 1] !== undefined ? [argv[argumentIndex + 1]] : [];
  });
  return values.flatMap((value) => value.split(",")).flatMap((ref) => /^#?(\d+)$/.exec(ref.trim())?.slice(1).map(Number) ?? []);
}

/**
 * An unreadable blocker is an unknown, never an umbrella.
 * @param number the blocker's row number
 * @param run runs a `gh` command and returns its output
 * @param repository the tracker the new row is filed in, where its blocker lives
 * @returns the blocker, `null` when it cannot be read
 */
export function readBlocker(number: number, run: typeof defaultRun, repository: string): BlockerRow | null {
  const { argumentsRunOf, blockerRowOf } = rows();
  return blockerRowOf({ number, repo: repository, run: argumentsRunOf(run) });
}
