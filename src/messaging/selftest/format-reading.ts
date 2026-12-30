/** A judged reading, as the command prints it. */
import { asWritten } from "../ledger/ledger.ts";
import type { SelftestReading, WaitedJudgement } from "./judge.types.ts";

export function formatReading(verdict: WaitedJudgement, reading: SelftestReading): string[] {
  return [
    `messaging:selftest ${verdict.result.toUpperCase()}${verdict.stage ? ` at the ${verdict.stage} stage` : ""}: ${verdict.detail}`,
    ...verdict.stages.map((stage) => `  ${stage.name.padEnd(6)} ${markOf(stage.ok).padEnd(11)} ${stage.note}`),
    `  waited ${Math.round(verdict.waitedMs / 1000)} s for the seat; recorded ${reading.recorded.length} message(s) that were NOT sent to any chat`,
    `ledger: ${reading.ledgerPath}`,
    `line: ${JSON.stringify(reading.line && asWritten(reading.line))}`,
  ];
}

function markOf(ok: boolean | null): string {
  return ok === null ? "not reached" : (ok ? "ok" : "FAILED");
}
