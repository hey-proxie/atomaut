/**
 * `atomaut eval calibrate`: measures each case before any trial, and writes how it is scored to its `held-out/scoring.json`. No builder runs and no model is called.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { casesDirectory, HELD_OUT_DIR } from "../capture/capture.ts";
import { capturedKeys, selectedCases } from "../run/cases.ts";
import { runsDirectory } from "../run/leftovers.ts";
import { prepareCase } from "../run/prepare.ts";
import { launcher } from "../run/processes.ts";
import { openRecord } from "../run/run.ts";
import type { CaseInput, OpenRun, RunContext, RunHost, RunSignals } from "../run/run.types.ts";
import { readScoring, removeScoring, writeScoring } from "../run/scoring/scoring-file.ts";
import { git } from "../run/task-tree.ts";
import { toolchainOf, wallRefusal } from "../run/wall.ts";
import type { CalibrateOptions, Calibrating, CapturedPull, CasePlan, Finding, Row, Session, SessionPlaces, Table, Task } from "./calibrate.types.ts";
import { measureCase, planCase, removeTrees, unmeasured, UnscorableError } from "./measure.ts";
import { Slots } from "./slots.ts";
import { caseTable, published, renderTable, tableOf, totalsLine } from "./table.ts";

const CANCELLED = 130;
/** Some case could not be measured, and is not marked either. */
const UNSETTLED = 1;
/** Cases made ready at once: each is a dependency install. */
const PREPARING = 3;

/**
 * Calibrates the cases asked for, prints their table, and answers the exit code: 0 when every case was settled, scorable or not, 1 when one could not be measured, or 130 when it was cancelled. A case that already has a scoring is
 * reported from it, unless `--again` was given. THROWS, before anything starts, on a run that is refused.
 * @param options what was asked
 * @param host what the calibration reads and runs with
 * @param signals where the table is printed and what cancels it
 */
export async function calibrate(options: CalibrateOptions, host: RunHost, signals: RunSignals): Promise<number> {
  const refusal = wallRefusal();
  if (refusal !== null) throw new Error(`${refusal}, so nothing is run`);
  const cases = casesAsked(options, host);
  return recorded(cases, options, { host, signals });
}

/** Settles `cases` as `options` ask, under a run record on the `host` that is removed, with all it made, when they are done; `signals` print and cancel. */
async function recorded(cases: readonly CaseInput[], options: CalibrateOptions, { host, signals }: Calibrating): Promise<number> {
  const folder = join(runsDirectory(host.stateDir), `calibrate-${host.now()}-${process.pid}`);
  const record = openRecord({ runFolder: folder, recordFolder: folder }, host);
  try {
    const context = contextOf(host, record, { logs: join(folder, "logs"), signals });
    return await calibrated(cases, { context, jobs: options.jobs, signals, failures: new Map() }, options);
  } finally {
    record.live.close();
  }
}

/** Settles those of `cases` that need it in `session`, then reports on all of them as `options` ask. */
async function calibrated(cases: readonly CaseInput[], session: Session, options: CalibrateOptions): Promise<number> {
  const { signals, context, failures } = session;
  await settle(cases.filter((each) => options.isAgain || each.scoring === null), session);
  report(tableFor(cases, failures), options, signals);
  signals.write(`logs: ${context.logs}\n`);
  if (signals.cancelled.aborted) return CANCELLED;
  return failures.size > 0 ? UNSETTLED : 0;
}

/** The named `cases`, else every captured one of `stateDir`, of both sets. */
function casesAsked({ cases }: CalibrateOptions, { stateDir }: RunHost): CaseInput[] {
  return selectedCases(stateDir, { cases: cases.length > 0 ? cases : capturedKeys(casesDirectory(stateDir)), set: null });
}

/** What the cases share: the `host`, the work folder and process record of `record`, and the `logs` folder and cancelling `signals`. */
function contextOf(host: RunHost, record: OpenRun, { logs, signals }: SessionPlaces): RunContext {
  const launch = launcher(record.live.add, signals.cancelled);
  return { work: record.work, logs, toolchain: toolchainOf(host.env, [homedir(), host.stateDir]), git, launch, builder: noBuilder, host };
}

const noBuilder: RunContext["builder"] = () => Promise.reject(new Error("a calibration runs no builder"));

/** Plans every one of `cases` in `session`, then measures them, those that run the whole suite first, since they take the longest. */
async function settle(cases: readonly CaseInput[], session: Session): Promise<void> {
  const inTurn = new Slots(PREPARING);
  const planned = await Promise.all(cases.map((input) => inTurn.run(1, () => settled(input, session, () => planOf(input, session)))));
  const plans = planned.filter((plan) => plan !== null).toSorted((a, b) => Number(b.isWholeSuite) - Number(a.isWholeSuite));
  const room = new Slots(session.jobs);
  await Promise.all(plans.map((plan) => room.run(plan.workers * 2, () => settled(plan.ready.input, session, () => measured(plan, session)))));
}

/** Runs one `step` of the case `input` in `session`. A case that turns out unscorable is written down; any other failure is shown and left to be measured again. */
async function settled<T>(input: CaseInput, session: Session, step: Task<T>): Promise<T | null> {
  try {
    return session.signals.cancelled.aborted ? null : await step();
  } catch (error) {
    stopped(input, error as Error, session);
    return null;
  }
}

/** What is left of the case `input` whose step threw `error`: nothing on a cancel, else its reason in `session`, and no tree. */
function stopped(input: CaseInput, error: Error, session: Session): void {
  if (session.signals.cancelled.aborted) return;
  if (error instanceof UnscorableError) keep(input, unmeasured(error.message), session);
  else failed(input, error, session);
  removeTrees(input, session.context);
}

function failed({ key }: CaseInput, error: Error, { context, signals, failures }: Session): void {
  writeFileSync(join(context.logs, `${key}-failure.log`), `${error.stack}\n`, { mode: 0o600 });
  failures.set(key, "it could not be calibrated: the run's log says why");
  signals.write(`${key}: could not be calibrated\n`);
}

async function planOf(input: CaseInput, { context, jobs }: Session): Promise<CasePlan> {
  removeScoring(input.folder);
  const ready = await prepareCase({ ...input, scoring: null }, context);
  if ("reason" in ready) {
    const [reason] = ready.reason.split(" could not be read:", 1);
    throw new UnscorableError(`it could not be prepared: ${reason}`);
  }
  return planCase(ready, jobs, context);
}

async function measured(plan: CasePlan, session: Session): Promise<void> {
  const { context, signals, jobs } = session;
  const finding = await measureCase(plan, { context, isSideBySide: plan.workers * 2 <= jobs });
  if (signals.cancelled.aborted) return;
  keep(plan.ready.input, finding, session);
  removeTrees(plan.ready.input, context);
}

function keep({ folder, key }: CaseInput, finding: Finding, { context, signals }: Session): void {
  writeScoring(folder, { version: 1, measuredAt: new Date(context.host.now()).toISOString(), node: process.version, ...finding });
  signals.write(`${key}: ${finding.reason === null ? "scorable" : `not scorable, ${finding.reason}`}\n`);
}

function tableFor(cases: readonly CaseInput[], failures: ReadonlyMap<string, string>): Table {
  const scorings = cases.flatMap(({ folder }) => readScoring(folder) ?? []);
  const latest = scorings.toSorted((a, b) => a.measuredAt.localeCompare(b.measuredAt)).at(-1);
  return tableOf(cases.map((each) => rowOf(each, failures.get(each.key))), { measuredAt: latest?.measuredAt ?? null, node: latest?.node ?? null });
}

function rowOf({ key, split, folder }: CaseInput, failure: string | undefined): Row {
  const scoring = failure === undefined ? readScoring(folder) : null;
  const reason = failure ?? (scoring === null ? "it was not measured" : scoring.reason);
  return {
    ticket: key, pullRequest: pullRequestOf(folder), set: split, scorable: reason === null, reason,
    merged: scoring?.proof.merged ?? null, base: scoring?.proof.base ?? null,
    targets: scoring?.targets.length ?? 0, guards: scoring?.guards.length ?? 0, setAside: (scoring?.setAside ?? []).map((test) => published(test)),
  };
}

/** The number of the merged pull request the case in `caseFolder` was captured from, or null. */
function pullRequestOf(caseFolder: string): number | null {
  const path = join(caseFolder, HELD_OUT_DIR, "pulls.json");
  if (!existsSync(path)) return null;
  return (JSON.parse(readFileSync(path, "utf8")) as readonly CapturedPull[]).at(-1)?.number ?? null;
}

function report(table: Table, { out }: CalibrateOptions, { write }: RunSignals): void {
  if (out !== null) keepTable(out, table);
  write(`\n${caseTable(table)}\n\n${totalsLine(table)}\n`);
}

function keepTable(folder: string, table: Table): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "result.json"), `${JSON.stringify(table, null, 2)}\n`);
  writeFileSync(join(folder, "table.md"), renderTable(table));
}
