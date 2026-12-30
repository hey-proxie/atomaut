// @ts-check
/**
 * The findings of a run that the daily cap governs, as pending filings.
 */
import { join } from "node:path";

import { findingHash,FOUND_FILE } from "../agent-filing/found.ts";
import type { Finding } from "../agent-filing/found.types.ts";
import { isExempt } from "../descent/exempt.ts";
import { foundByLine } from "../descent/line.ts";
import type { Run, RunFiles } from "../gather.types.ts";
import { FOUND_PREFIX } from "../ledger.ts";
import type { PassState } from "../pass-state.ts";
import { severityField } from "../pending.ts";
import type { Filing, PendingFinding } from "../pending.types.ts";
import { didSettleAside } from "./aside.ts";
import { holdUnread } from "./held-again.ts";
import type { Bound } from "./moved.types.ts";
import { isOpen, onceEach, sinceOf } from "./runs.ts";

/**
 * The findings of `run` that the cap governs, with a line said for each thing in its file that was not read.
 * @param state the pass
 * @param file the run's file as read
 * @param file.run a run on the queue, or one that left it with something held
 * @param file.found what its findings file holds
 * @param bound where the findings bound for another board are collected
 */
export async function pendingFindings(state: PassState, file: Pick<RunFiles, "run" | "found">, bound: Bound<PendingFinding>[]): Promise<PendingFinding[]> {
  const { run } = file;
  const { findings, skipped, unread } = file.found;
  for (const line of skipped) state.say(`board filing: ${line}`);
  if (unread === true) holdUnread(state, run, FOUND_PREFIX);
  const read = await Promise.all(onceEach(findings, ({ title }) => title).map(async (found) => ({ found, finding: await findingOf(state, run, found) })));
  const open = read.filter(({ finding }) => isOpen(state, run, finding.id));
  const pending: PendingFinding[] = [];
  for (const { found, finding } of open) if (!(await didSettleAside(state, { run, found, finding, bound }))) pending.push(finding);
  return pending;
}

/**
 * The finding `found` of `run`, as a pending filing.
 * @param state the pass
 * @param run a run on the queue, or one that left it with something held
 * @param found the finding
 */
async function findingOf(state: PassState, run: Run, found: Finding): Promise<PendingFinding> {
  const id = `${FOUND_PREFIX}${run.key}:${findingHash(found.title)}`;
  return { kind: "finding", id, title: found.title, runKey: run.key, since: await sinceOf(state, id, join(run.dir, FOUND_FILE)), released: state.marked.released.has(id), filing: filingOfFinding(run.key, found), exempt: isExempt(found), ...severityField(found.severity) };
}

/**
 * The finding `found` of the run `runKey`, as the filing it is. PURE.
 * @param runKey the run's ticket key
 * @param found the finding
 */
function filingOfFinding(runKey: string, found: Finding): Filing {
  const severity = found.severity === undefined ? "" : `Severity: ${found.severity}\n\n`;
  return { title: found.title, description: `${found.description}\n\n${severity}${foundByLine(runKey)}\n`, who: `${runKey}'s worker`, decision: `filed by ${runKey}'s worker: found outside its Region` };
}
