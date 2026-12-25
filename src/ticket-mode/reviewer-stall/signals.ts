// @ts-check
/** What the board says of a stalled reviewer (HEY-260): a `reviewer-stalled` signal for `needs_attention`, and its board-log lines, with what the pane showed redacted. */
import { existsSync } from "node:fs";
import type { ReviewerRef } from "../../plugins/contracts/reviewer.types.ts";
import { boardSignalsPath, loadSignals, setSignals } from "../board-signals/store.ts";
import { redactForLog } from "../pane-screen/pane-redact.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { heldBy } from "../pool/standoff/pool-standoff.ts";
import { log } from "../pool/pool-state.ts";
import { splitHeadKey } from "../reviewer-port/reviewer-port.ts";
import { isReported } from "./decide.ts";
import { readStalls, stallsPath } from "./record.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import type { StallRecord } from "./record.types.ts";

/**
 * Writes the signals of the heads of the pool that are to be reported now, in place of the last ones.
 *
 * @param context the pool whose heads are read
 */
export function writeSignals(context: PoolContext): void {
  const { stateDir: stateDirectory } = context.settings;
  const signals = Object.entries(readStalls(stateDirectory)).filter(([, record]) => isReported(record, context.now())).map(([key, record]) => signalOf(context, key, record));
  if (signals.length === 0) return clearSignals(stateDirectory);
  setSignals(stateDirectory, "reviewer-stalls", signals);
}

/** Writes the one signal of a board whose records in `stateDirectory` cannot be read, with `why`: until they can, no stalled reviewer is recovered. */
export function reportUnreadable(stateDirectory: string, why: string): void {
  const path = stallsPath(stateDirectory);
  setSignals(stateDirectory, "reviewer-stalls", [{ kind: "reviewer-stalled", key: null, target: path, since: null, reason: redactForLog(`no stalled reviewer is recovered: ${why}`), act: `repair or move aside ${path}` }]);
}

/** Drops the stalled reviewers the signals file in `stateDirectory` still lists. A board with none writes no file. */
export function clearSignals(stateDirectory: string): void {
  if (hasSignalsToClear(stateDirectory)) setSignals(stateDirectory, "reviewer-stalls", []);
}

/** Whether the signals file in `stateDirectory` still lists a stalled reviewer. */
const hasSignalsToClear = (stateDirectory: string): boolean => existsSync(boardSignalsPath(stateDirectory)) && loadSignals(stateDirectory).some(({ kind }) => kind === "reviewer-stalled");

function signalOf(context: PoolContext, key: string, record: StallRecord): BoardSignal {
  const { url, head } = splitHeadKey(key);
  const tried = triedWords(record);
  return {
    kind: "reviewer-stalled", key: heldBy(context, url)?.ticket.key ?? null, target: url, since: record.stalledAt ?? null,
    reason: redactForLog(`the reviewer of ${url} at ${head.slice(0, 8)} is stalled: ${showing(record)}${tried === "" ? "" : `; ${tried}`}`),
    act: `review(pull: "${url}", restart: true, confirm: true)`,
  };
}

/** What was tried for a head, and when, by its record's `continuedAt`, `replacedAt` and `failed`. PURE. */
function triedWords({ continuedAt, replacedAt, failed }: StallRecord): string {
  return [
    ...(continuedAt === undefined ? [] : [`continued at ${continuedAt.map(clock).join(" and ")}`]),
    ...(replacedAt === undefined ? [] : [`replaced at ${clock(replacedAt)}`]),
    ...(failed === undefined ? [] : [`not recovered: ${failed}`]),
  ].join(", ");
}

/** What the reviewer of `record` shows that makes it stalled, in words. PURE. */
export const showing = (record: StallRecord): string => record.error ?? `no new output since ${clock(record.stalledAt)}`;

const clock = (at: number | undefined): string => (at === undefined ? "?" : `${new Date(at).toISOString().slice(11, 16)}Z`);

/** One board-log line of the pull request `ref`: `words`, redacted. */
export function say(ref: ReviewerRef, words: string): void {
  log(redactForLog(`${ref.pr}: ${words}`));
}
