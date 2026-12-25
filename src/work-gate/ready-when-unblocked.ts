/**
 * A leaf at load time: this file does not import `work-gate.ts`, which imports it, so the clearings and the not-startable list are passed in.
 */
import { ANSWER_PREFIX, BACKLOG_LABEL, NEEDS_CHAIRMAN_LABEL } from "../project/project-vocabulary.ts";
import { CLAIM_LABEL, READY_LABEL } from "../claims/claim-labels.ts";
import { REPO } from "../project/project-identity.ts";
import { githubIo, ineligibility, mergedClosersOf, PARKED } from "../queue/unpark-satisfied.ts";
import { waitingOn } from "../holds/waiting-condition.ts";
import { rows } from "../plugins/rows.ts";

/** The body line a filer writes. A heading prefix is tolerated, the value is exactly `yes` (any other word is not a declaration). */
const DECLARATION = /^[ \t]*#{0,6}[ \t]*Ready-when-unblocked:[ \t]*yes[ \t]*$/im;
/** The log line's tail, which the Open-check's PROMOTED count greps for. */
export const PROMOTED_REASON = "blockers cleared, Ready-when-unblocked";

type LiveRow = { labels: string[], state: string, body: string, blockedBy: { nodes?: { number?: number, state?: string }[] } };
export type ReadyIo = { read: (number: number) => LiveRow, mergedClosers: (number: number) => { number: number, mergedAt: string }[],
           promote: (number: number) => { ok: true } | { ok: false, refusal: string } };
export type ReadyResult = { promoted: number[], kept: { number: number, reason: string }[], errors: { number: number, message: string }[] };

/**
 * @param body the row's body as text; a missing one declares nothing
 * @returns does the row declare that it is complete except for its edges
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- a null body is read as an empty one through `??`, which a default parameter would not do
export const hasReadyWhenUnblockedDeclaration = (body: unknown): boolean => DECLARATION.test(String(body ?? ""));

const labelsOf = (row: any): string[] => (row?.labels ?? []).map((label: any) => String(label?.name ?? label));

/**
 * PROMOTE EVERY CLEARED ROW THAT DECLARED `Ready-when-unblocked: yes` AND STILL PASSES. A row without the line is not mentioned at all (today's order for it is unchanged). A failure on one row is an
 * error NAMING it and the pass goes on. The tick's own row object gets the labels it now has, so the order cause that runs next in the same tick does not offer the row it has just promoted.
 * @param options the clearings the tick found, and the labels and time the checks use
 * @param options.clearings the cleared rows the tick found, each with its `row`
 * @param options.notStartable the labels that mean a row is not startable
 * @param options.now the tick's time, in milliseconds
 * @param io the reads and the promotion, against GitHub or a fake
 */
export function promoteReadyWhenUnblocked({ clearings, notStartable, now }: { clearings: { row: any; }[]; notStartable: readonly string[]; now: number; }, io: ReadyIo): ReadyResult {
  const result: ReadyResult = { promoted: [], kept: [], errors: [] };
  for (const clearing of clearings) {
    if (!hasReadyWhenUnblockedDeclaration(clearing.row.body)) continue;
    clearing.row.labels = stepClearing({ clearing, result, io, notStartable, now }) ?? clearing.row.labels;
  }
  return result;
}

function stepClearing({ clearing, result, io, notStartable, now }: { clearing: { row: any; }; result: ReadyResult; io: ReadyIo; notStartable: readonly string[]; now: number; }): { name: string; }[] | null {
  try {
    return recordOutcome({ clearing, result, why: tryPromote({ row: clearing.row, io, notStartable, now }) });
  } catch (error) {
    result.errors.push({ number: Number(clearing.row.number), message: Error.isError(error) ? error.message.split("\n", 1)[0] : String(error) });
    return null;
  }
}

function recordOutcome({ clearing, result, why }: { clearing: Parameters<typeof stepClearing>[0]["clearing"]; result: ReadyResult; why: string | null; }): { name: string; }[] | null {
  if (why !== null) {
    result.kept.push({ number: Number(clearing.row.number), reason: why });
    return null;
  }
  result.promoted.push(Number(clearing.row.number));
  return [READY_LABEL, ...labelsOf(clearing.row).filter((label) => label !== BACKLOG_LABEL)].map((name) => ({ name }));
}

/**
 * ONE ROW: the checks, then the promotion. THROWS on a failed read or an unexpected promote failure, which the caller records NAMING the row. A closed edge is not proof the row is still true, so the declared line starts the checks and never replaces them. A refusal at any step leaves the row as it was, so product-manager is asked about it as before.
 * @param options the row as the tick read it, the reads and the promotion, and the labels and time the checks use
 * @param options.row the row as the tick read it
 * @param options.io the reads and the promotion, against GitHub or a fake
 * @param options.notStartable the labels that mean a row is not startable
 * @param options.now the tick's time, in milliseconds
 *     @returns why the row was left alone, or `null` when promoted
 */
function tryPromote({ row, io, notStartable, now }: { row: any; io: ReadyIo; notStartable: readonly string[]; now: number; }): string | null {
  const number = Number(row.number);
  const live = io.read(number);
  const why = notPromotable({ number, live, notStartable, now }) ?? ineligibility({ number, body: live.body }, live.labels, io.mergedClosers);
  if (why !== null) return why;
  const promoted = io.promote(number);
  return promoted.ok ? null : promoted.refusal;
}

/**
 * WHY A FRESHLY READ ROW IS NOT THIS MODULE'S TO PROMOTE, or `null`. The tick's copy is seconds old; a label or an amendment made since is exactly the "since" the body check exists for. `row-file --promote` does not look at edges, so an edge that reopened since the tick read it is a wait again.
 * @param options the row's number, its fresh read, and the labels and time the checks use
 * @param options.number the row's number
 * @param options.live the row as a fresh read gives it
 * @param options.notStartable the labels that mean a row is not startable
 * @param options.now the tick's time, in milliseconds
 */
function notPromotable({ number, live, notStartable, now }: { number: number; live: LiveRow; notStartable: readonly string[]; now: number; }): string | null {
  if (live.state !== "OPEN") return `#${number} is ${live.state}`;
  const standing = [CLAIM_LABEL, READY_LABEL, PARKED, NEEDS_CHAIRMAN_LABEL, ...notStartable].filter((label) => live.labels.includes(label));
  const answer = live.labels.find((label) => label.startsWith(ANSWER_PREFIX));
  if (answer || standing.length > 0) return `it now carries ${[...standing, ...(answer ? [answer] : [])].map((label) => `\`${label}\``).join(", ")}`;
  if (!live.labels.includes(BACKLOG_LABEL)) return `it no longer carries \`${BACKLOG_LABEL}\``;
  if (!hasReadyWhenUnblockedDeclaration(live.body)) return "its body no longer declares `Ready-when-unblocked: yes`";
  const waiting = waitingOn({ labels: live.labels.map((name) => ({ name })), body: live.body, blockedBy: live.blockedBy }, undefined, now);
  return waiting === null ? null : `it is waiting again (${waiting.kind})`;
}

export function reportReadyWhenUnblocked(result: ReadyResult, log: (line: string) => void) {
  for (const number of result.promoted) log(`PROMOTED #${number} (${PROMOTED_REASON})\n`);
  for (const { number, reason } of result.kept) log(`NOT PROMOTED #${number} (Ready-when-unblocked declared): ${reason.split("\n", 1)[0]} -- product-manager is asked as before\n`);
  for (const { number, message } of result.errors) log(`COULD NOT promote #${number} (Ready-when-unblocked declared): ${message} -- product-manager is asked as before\n`);
}

/**
 * THE REAL WORLD, through the gate's own `gh` runner. The promotion is `unpark-satisfied`'s `promote` (a `row-file --promote` child), so there is one promotion act in the gate and not two.
 * @param run the gate's own `gh` runner: an argument list in, its output out
 */
export function githubReadyIo(run: (commandArguments: string[]) => string): ReadyIo {
  const github = githubIo(run);
  return {
    read: (number) => {
      return rows().rowForPromotion({ repo: REPO, number, run });
    },
    mergedClosers: (number) => mergedClosersOf(number, run),
    promote: github.promote,
  };
}
