/**
 * One run's walk: the state a run starts with, the step it repeats for each candidate path, and the loop that stops when the run's budget or its time is spent.
 */
import { youngByItself, type PathStatus } from "./entry-age-and-owner.ts";
import { agedFamilyOf, familyOf, relativeUnder } from "./family-names.ts";
import { heldEntries, processStrings, selfSessions } from "./process-holds.ts";
import { openPullRequestsOnce } from "./open-pull-requests.ts";
import type { PruneReport } from "./report-text.ts";
import { ACTIVITY_WINDOW_MS, MAX_EXAMINED_PER_RUN, MAX_REMOVALS_PER_RUN, MAX_RUN_MS, RemovalBudget, type PruneDeps } from "./run-options.ts";
import { sweepOne } from "./sweep-one.ts";
import { refuse, youngAgedReason, type Authorities } from "./verdicts.ts";

export type SweepRun = { tmpRoot: string; deps: PruneDeps; now: number; windowMs: number | undefined; fixtureWindowMs: number | undefined; env: NodeJS.ProcessEnv; owner: ((path: string) => PathStatus) | undefined; uid: number | undefined; maxExamined: number; strings: string[] | "unknown"; readOpenPrs: () => Set<number> | "unknown"; budget: RemovalBudget; report: PruneReport; read: { other: number; aged: number; }; stopAt: number; };

export function startRun({ tmpRoot, now, topRead, queue, deps }: { tmpRoot: string; now: number; topRead: import("node:fs").Dirent[] | null; queue: string[]; deps: PruneDeps; }): SweepRun {
  const { windowMs, fixtureWindowMs, env = process.env, run, procRoot, owner, maxRemovals = MAX_REMOVALS_PER_RUN, maxExamined = MAX_EXAMINED_PER_RUN, maxMs = MAX_RUN_MS, uid = process.getuid?.() } = deps;
  const strings = processStrings(procRoot);
  const budget = new RemovalBudget(maxRemovals);
  const report: PruneReport = { tmpEntries: topRead === null ? "unknown" : topRead.length, examined: 0, candidates: queue.length, removable: [], refused: [], removed: [], partial: [], failed: [] };
  const stopAt = Date.now() + maxMs;
  return {
    tmpRoot, deps, now, windowMs, fixtureWindowMs, env, owner, uid, maxExamined, strings,
    readOpenPrs: openPullRequestsOnce(run), budget, report, read: { other: 0, aged: 0 }, stopAt,
  };
}

export function sweepAll(queue: string[], run: SweepRun): void {
  for (const path of queue) {
    if (run.budget.isSpent() || Date.now() >= run.stopAt) break;
    sweepCandidate(path, run);
  }
}

function sweepCandidate(path: string, run: SweepRun): void {
  const { read, report } = run;
  const aged = agedFamilyOf(relativeUnder(path, run.tmpRoot) ?? "").family === "aged";
  if (aged && youngByItself(path, run.now, run.windowMs ?? ACTIVITY_WINDOW_MS)) return refuseYoungAged(path, run);
  const family = aged ? "aged" : "other";
  if (read[family] >= run.maxExamined) return;
  read[family] += 1;
  report.examined += 1;
  sweepOne(path, { tmpRoot: run.tmpRoot, authorities: authoritiesFor(path, run), budget: run.budget, report, deps: run.deps });
}

function refuseYoungAged(path: string, run: SweepRun): void {
  const { report } = run;
  report.examined += 1;
  report.refused.push(refuse(path, "aged", youngAgedReason(run.windowMs ?? ACTIVITY_WINDOW_MS)));
}

function authoritiesFor(path: string, run: SweepRun): Authorities {
  return {
    openPrs: familyOf(relativeUnder(path, run.tmpRoot) ?? "").family === "review" ? run.readOpenPrs() : new Set(),
    held: heldEntries([path], run.strings), selfSessions: selfSessions(run.env), now: run.now,
    windowMs: run.windowMs, fixtureWindowMs: run.fixtureWindowMs, agedOwner: run.uid, owner: run.owner,
  };
}
