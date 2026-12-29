/** What a self-test run leaves behind: the state file, the ledger line, and the report `ceo` is owed. */
import { appendFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { homeProjectDeclaration } from "../../project/project-config.ts";
import { RECIPIENT } from "../converse.ts";
import type { AfterRunInput, AfterRunOutcome, FinishInput, VerdictSummary } from "./run-record.types.ts";
import type { SelftestState } from "./selftest-state.types.ts";
import type { TickOutcome } from "./tick.types.ts";

export function finish({ paths, state, current, verdict, at, updateId, lead }: FinishInput): TickOutcome {
  const done = afterRun(state, { version: current, verdict, at });
  writeState(paths.state, done.state);
  appendFileSync(paths.ledger, `${JSON.stringify({ direction: "selftest", updateId, result: verdict.result, stage: verdict.stage, detail: verdict.detail, version: current, ts: new Date(at).toISOString() })}\n`, { mode: 0o600 });
  return { lines: [`messaging selftest ${verdict.result.toUpperCase()}${verdict.stage ? ` at ${verdict.stage}` : ""} for ${current}: ${verdict.detail} (${lead})`], report: done.report };
}

/**
 * Write whole, then rename: a tick killed mid-write leaves the old state, never half of a new one.
 * @param path the state file
 * @param state the state to write
 */
export function writeState(path: string, state: SelftestState) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, `${JSON.stringify(state)}\n`);
  renameSync(`${path}.tmp`, path);
}

/**
 * The state after a finished run, and the one report `ceo` is owed (null when it was told this already).
 * @param state the state before the run
 * @param options the finished run
 * @param options.version the release version the run was for
 * @param options.verdict the judged result of the run
 * @param options.at when the run finished, in ms
 */
function afterRun(state: SelftestState, { version, verdict, at }: AfterRunInput): AfterRunOutcome {
  const isPassed = verdict.result === "pass" || verdict.result === "degraded";
  const key = `${version}:${verdict.result}:${verdict.stage}`;
  const isOwed = verdict.result !== "pass" && state.lastReported !== key;
  return {
    state: { ...state, pending: null, lastPassed: isPassed ? version : state.lastPassed, lastAttemptAt: isPassed ? null : at, lastRed: isPassed ? null : verdict.stage, lastReported: verdict.result === "pass" ? null : key },
    report: isOwed ? reportText(verdict, version) : null,
  };
}

/**
 * The report `ceo` reads; no clock in it, so a repeat of the same failure is the same words.
 * @param verdict the judged result to report
 * @param verdict.result pass, degraded, red or pending
 * @param verdict.stage the stage that failed, or null
 * @param verdict.detail what the judge says about the result
 * @param version the release version the result is for
 */
export function reportText(verdict: VerdictSummary, version: string): string {
  const head = verdict.result === "red" ? `RED at the ${verdict.stage} stage` : `DEGRADED, not green: the ${RECIPIENT} did not take it`;
  return [
    `atomaut messaging:selftest, ${version}: the chairman's path (listen, queue, seat, back) is ${head}.`,
    verdict.detail,
    "The chairman was sent nothing and has not been told: this is a check, and the recorder took the acknowledgement.",
    "Reading: `pnpm exec atomaut messaging:selftest` walks it again and prints the stages. Row: " + homeProjectDeclaration().tracker[0].repo + "#3540.",
  ].join("\n");
}
