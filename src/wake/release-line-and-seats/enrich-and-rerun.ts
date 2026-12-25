/**
 * The enrichment of a tick's orders before delivery: the decision dependencies they share, the rerun of a required check red on a GitHub 5xx, and the note on a same-head re-fail.
 */
import { appendFileSync } from "node:fs";
import { dirname } from "node:path";
import { routeEngineer } from "../../routes/engineer-route.ts";
import { decisionLogPathFrom, decisionSwitchesPath } from "../../decisions/decision-provider.ts";
import { failingAssertionLines } from "../../ci/ci-failure-class.ts";
import type { CiFailure, Gh } from "../../ci/ci-failure-class.types.ts";
import { CI_RERUN_LEDGER_FILE, rerunLedgerLine, rerunRedOn5xx } from "../../ci/ci-rerun-on-5xx.ts";
import { redRunOfHead, rerunFailedJobsOf } from "../../ticket-port/ci-reads.ts";
import { HOME_SETTINGS } from "../../project/project-config.ts";
import { firstLine } from "../../agents/herdr-agents.ts";
/**
 * #4888: THE RED-CHECK ORDER AND THE REVIEWER'S ORDER ARE EACH PUT TO THE PROVIDER, here, at the one async seam the tick has. `work-gate.ts` is synchronous end to end, so the gate cannot
 * await a provider; it writes the order, and the tick classifies it just before delivery, beside {@link routesForStarts}. Both are capped at {@link ENRICH_AHEAD} per tick, never throw, and
 * leave an order as the gate wrote it whenever the facts could not be read or no provider answered.
 */
export const ENRICH_AHEAD = 3;
export type EnrichDeps = { host: Parameters<typeof routeEngineer>[1]["host"]; ledgerPath: string; projectDir?: string; gh?: Gh };

export const enrichDecisionDeps = ({ host, ledgerPath, projectDir = HOME_SETTINGS }: EnrichDeps, id: string) =>
  ({ host, switchesPath: decisionSwitchesPath(projectDir), logPath: decisionLogPathFrom(ledgerPath), id });

/**
 * agent-org#1217 (follow-up to #1180): A REQUIRED CHECK RED ON A GITHUB 5xx IS RERUN ONCE, here, through the ticket port. Returns the note the order gains, or `null` for today's route:
 * the flag is off (nothing is read, so OFF is byte for byte), the decider says `owner`, or the red could not be read. `rerun` says the jobs were rerun and the order has nothing left to ask;
 * a refused rerun is `owner` with its reason as the note. Never throws: a rerun that cannot be made leaves the order as the gate wrote it.
 *
 * @param red the required check that is red: its repository, pull request number and head
 * @param red.repo the repository the pull request is in
 * @param red.number the pull request's number
 * @param red.head8 the first eight characters of its head
 * @param failure the check's failure, with its error lines and its reruns so far
 * @param options the seams and the settings the rerun goes through
 * @param options.gh the runner of GitHub's commands
 * @param options.flags the rerun's switch
 * @param options.flags.enabled whether the rerun is enabled
 * @param options.ledgerPath the ledger the rerun is recorded in
 * @param options.now the time now, in epoch milliseconds
 */
export function rerunRedOnServerError(red: { repo: string; number: number; head8: string }, failure: CiFailure, { gh, flags, ledgerPath, now }: { gh: Gh; flags: { readonly enabled: boolean }; ledgerPath: string; now: number }): { rerun: boolean; note: string } | null {
  if (!flags.enabled) return null;
  const seat = seatOfRed(red, gh);
  if (seat === null) return null;
  const decision = rerunRedOn5xx({ log: failure.errorLines.join("\n"), conclusion: seat.conclusion, rerunsOnThisHead: failure.rerunAlready }, flags);
  if (decision.action !== "rerun") return null;
  const refused = rerunFailedOrNote({ red, seat, gh });
  if (refused !== null) return refused;
  rerunLogged({ red, seat, decision, ledgerPath, now });
  return { rerun: true, note: "The tick has rerun this check's failed jobs once itself, because the last error in the log was a GitHub 5xx, not your code. Change nothing; if the check is red again at this head, the failure is yours." };
}

function seatOfRed(red: Parameters<typeof rerunRedOnServerError>[0], gh: Gh): ReturnType<typeof redRunOfHead> {
  try {
    return redRunOfHead(red.repo, { number: red.number, head8: red.head8 }, gh);
  } catch (err) {
    process.stderr.write(`wake: could not read the run of pull request ${red.number} to rerun it (${firstLine(err)}) -- the order as the gate wrote it.\n`);
    return null;
  }
}

function rerunFailedOrNote({ red, seat, gh }: { red: Parameters<typeof rerunRedOnServerError>[0]; seat: NonNullable<ReturnType<typeof redRunOfHead>>; gh: Gh; }): { rerun: boolean; note: string } | null {
  try {
    rerunFailedJobsOf(red.repo, seat.runId, gh);
    return null;
  } catch (err) {
    return { rerun: false, note: `The tick tried to rerun this check's failed jobs, because its last error was a GitHub 5xx, and GitHub refused: ${firstLine(err)}. The failure is yours.` };
  }
}

function rerunLogged({ red, seat, decision, ledgerPath, now }: { red: Parameters<typeof rerunRedOnServerError>[0]; seat: NonNullable<ReturnType<typeof redRunOfHead>>; decision: ReturnType<typeof rerunRedOn5xx>; ledgerPath: string; now: number; }): void {
  const line = rerunLedgerLine(red.repo, seat.runId, { head8: red.head8, decision });
  process.stderr.write(`wake: ${line}\n`);
  writeRerunLedger({ ledgerPath, now, runId: seat.runId, line });
}

function writeRerunLedger({ ledgerPath, now, runId, line }: { ledgerPath: string; now: number; runId: NonNullable<ReturnType<typeof redRunOfHead>>["runId"]; line: string; }): void {
  try {
    appendFileSync(`${dirname(ledgerPath)}/${CI_RERUN_LEDGER_FILE}`, `${now}\t${line}\n`);
  } catch (err) {
    process.stderr.write(`wake: could not write the rerun ledger line for run ${runId} (${firstLine(err)}); the rerun was requested.\n`);
  }
}

/**
 * The failing assertion(s) a same-head re-fail's order carries, or `null` when the log named none.
 *
 * @param errorLines the lines of the run's log that failed
 */
export function refailNote(errorLines: readonly string[]): string | null {
  const lines = failingAssertionLines(errorLines);
  return lines.length === 0 ? null : `The failing assertion, from this run's log:\n${lines.map((line) => `    ${line}`).join("\n")}`;
}
