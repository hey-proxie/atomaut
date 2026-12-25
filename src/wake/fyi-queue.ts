import type { EndingRecord } from "./fyi-queue.types.ts";
import { readFileSync } from "node:fs";
export { handoffBacklog, waitedFor } from "../ticket-mode/seat-prompt/handoff-queue.ts";
export { CLEAR_SETTLE_MS, clearContext, compactContext, prepareContext } from "../ticket-mode/seat-prompt/context-reset.ts";
export { CONTEXT_PLACEHOLDER, HOST_REPOS, PRIMARY_CHECKOUT, addressed, launchAdvice, spawnedPrompt, trackerRepositoryOf } from "../ticket-mode/seat-prompt/delivered-text.ts";
export { BATCH_WRAPPER_BYTES, fitBatch, foldFyis } from "../ticket-mode/seat-prompt/handoff-batch.ts";
export { NO_CLEAR_NOTE, wakeIdOf } from "../ticket-mode/seat-prompt/seat-delivery.ts";
export { dropExpiredFyis, expiredFyiLine, retireRiddenFyis, ridingGateOrders } from "./fyi-queue/fyi-drops-and-riding.ts";
export { backlogReport, isAbsent, staleReport } from "./fyi-queue/backlog-reports.ts";
export { ENTER_BOUND_MS, READY_BOUND_MS, SUBMIT_BOUND_MS, readAgent } from "./fyi-queue/start-readiness.ts";
export { promptTarget } from "./fyi-queue/prompt-delivery.ts";
export { deliver } from "./fyi-queue/order-delivery.ts";

/**
 * The session that wrote an order, from the line `prompt-session` puts in front of every prompt
 * ({@link attributed} in that file), or `null` when the order names nobody.
 * @param prompt the order's text, as the gate sent it
 */
export function authorOf(prompt: string): string | null {
  const found = /^Sent to you by `([^`]+)`/.exec(prompt);
  return found === null ? null : found[1];
}

/**
 * The reviewer instances' endings, from `reviewer-endings`: one JSON line per instance {@link endFinishedReviewers}
 * closed. A missing file is no endings. A LINE THAT CANNOT BE PARSED IS SKIPPED, the opposite of the spare ledger's
 * rule and for the opposite reason: that file counts failures, so an unreadable line must count against it; this
 * one is EVIDENCE OF AN ENDING, and an unreadable line cannot establish one -- an order is only ever dropped on
 * evidence that was read.
 * @param path the file of endings
 * @param read reads the file, `readFileSync` by default
 */
export function readReviewerEndings(path: string, read: typeof readFileSync = readFileSync): EndingRecord[] {
  const text = endingsTextOf(path, read);
  if (text === null) return [];
  return text.split("\n").filter((line) => line.trim() !== "").flatMap(endingOfLine);
}

function endingsTextOf(path: string, read: typeof readFileSync): string | null {
  try {
    return String(read(path, "utf8"));
  } catch (error) {
    if ((error as any)?.code === "ENOENT") return null;
    throw error;
  }
}

function endingOfLine(line: string): EndingRecord[] {
  try {
    return [JSON.parse(line)];
  } catch {
    return [];
  }
}
