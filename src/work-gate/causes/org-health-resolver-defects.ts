import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { stateEntryPath } from "../../host/host-config.ts";
import { blockingImpactTick, resolverOf } from "../../blocking-impact.ts";
import { resolverDefectKey, resolverDefectText, RESOLVER_DEFECT_LABEL } from "../pr-owners.ts";
import type { ResolverDefect } from "../pr-owners.types.ts";
import { defaultRun } from "../reads/read-memo-and-exit.ts";
import { rows } from "../../plugins/rows.ts";
import { comparablePrFiles, labelledRows, sessionOf } from "../vocabulary.ts";
import { attempt } from "../../lib/attempt.ts";
import type { LineSink } from "../index.types.ts";
import type { BlockingImpactInput, ClassRowFiling, DefectWriteOptions, FileResolverDefectsOptions, UnfiledDefects } from "../org-health-resolver-defects.types.ts";

/** Where the pull requests already reported as resolver defects are remembered between ticks: each tick is a fresh process. */
const RESOLVER_DEFECTS_STATE = "resolver-defects.json";

/**
 * File each resolver defect once per pull request, on one row. A pull request that reaches `ceo`'s rung while naming a live claimant is the
 * resolver failing, and the order to `ceo` reads as routing, so without this the class ends as a hand route every time.
 * The CLASS has one open row (`resolver-defect`): the first defect files it, later ones comment on it. A pull request is remembered only after its
 * write LANDED, so a refused `gh` is retried next tick, and one that landed is never written twice. Returns how many were written.
 * @param defects the resolver defects this tick found
 * @param options where the writes go and where the filed pull requests are remembered
 * @param options.run runs `gh` with the given arguments and returns its output
 * @param options.statePath the file that remembers which pull requests are already filed
 * @param options.log where a line about a failed read or write goes; stderr by default
 */
export function fileResolverDefects(defects: ResolverDefect[], { run = defaultRun, statePath = stateEntryPath(RESOLVER_DEFECTS_STATE), log = (line) => process.stderr.write(line) }: FileResolverDefectsOptions = {}): number {
  if (defects.length === 0) return 0;
  const { filed, written } = fileUnfiledDefects(defects, readFiledDefects(statePath, log), { run, log });
  if (written > 0) writeFiledDefects(statePath, filed, log);
  return written;
}

function fileUnfiledDefects(defects: ResolverDefect[], filed: Record<string, string>, { run, log }: DefectWriteOptions): UnfiledDefects {
  const next = { ...filed };
  let written = 0;
  // eslint-disable-next-line clean-code/max-block-statements -- the continue form is what prefer-continue asks for, and filing the defect in a helper would mutate `next` as a parameter
  for (const defect of defects) {
    if (!(isUnfiled(defect, next) && isResolverDefectFiled(defect, { run, log }))) continue;
    next[resolverDefectKey(defect)] = new Date().toISOString();
    written++;
  }
  return { filed: next, written };
}

function isUnfiled(defect: ResolverDefect, filed: Record<string, string>): boolean {
  return !Object.hasOwn(filed, resolverDefectKey(defect));
}

/** How many reported pull requests are remembered: far more than are ever open at once, so a closed one is forgotten long after it could come back. */
const RESOLVER_DEFECTS_KEPT = 500;

function readFiledDefects(path: string, log: LineSink): Record<string, string> {
  return existsSync(path) ? parseFiledDefects(path, log) : {};
}

function parseFiledDefects(path: string, log: LineSink): Record<string, string> {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    log(`resolver-defect: ${path} is unreadable (${(error as Error).message}); every defect still open is filed again (#4386)\n`);
    return {};
  }
}

function writeFiledDefects(path: string, filed: Record<string, string>, log: LineSink) {
  const written = attempt(() => {
    mkdirSync(dirname(path), { recursive: true });
    const scratch = `${path}.${process.pid}.tmp`;
    const kept = Object.entries(filed).slice(-RESOLVER_DEFECTS_KEPT);
    writeFileSync(scratch, JSON.stringify(Object.fromEntries(kept)));
    renameSync(scratch, path);
  });
  if (!written.ok) log(`resolver-defect: could not remember what was filed in ${path} (${(written.error as Error).message}); the next tick files it again (#4386)\n`);
}

/**
 * The one place the gate calls the shelved-rows count. A holder is resolved from the `session:` label on the row or pull request the reason names; the row write on a held row goes
 * through `gh issue comment`, the wake through the order returned. Never throws (`blockingImpactTick` reports and returns nothing).
 * A keyed tracker's shelving carries its `repo`, and `trackers` holds each keyed tracker's open rows by repository, so a bare `#N` in its reason is looked for among THAT tracker's rows.
 * @param args the shelved rows and what they are resolved against
 * @param args.shelved the rows the gate has shelved, each with the reason it names
 * @param args.openRows the open rows a holder is looked up among
 * @param args.trackers each keyed tracker's open rows, by repository
 * @param args.prs the open pull requests
 * @param args.stateDir the directory the tick keeps its state in
 */
export function blockingImpactOrders({ shelved, openRows, trackers, prs, stateDir }: BlockingImpactInput) {
  const resolve = resolverOf({ rows: openRows, prs, trackers, sessionOf, closesOf: (pr) => comparablePrFiles([pr])[0]?.closes ?? [] });
  return blockingImpactTick({ blocked: shelved, resolve, stateDir, now: Date.now(), comment: (row, body, repository) => { rows().commentOnRow({ number: row, body, aim: repository, run: defaultRun }); } });
}

/**
 * One defect onto the class row: a comment on the open one, or a new row when there is none. `false` when `gh` refused, and says so.
 * @param defect the resolver defect to file
 * @param options the `gh` runner and the log
 * @param options.run runs `gh` with the given arguments and returns its output
 * @param options.log where a line about a refused write goes
 */
function isResolverDefectFiled(defect: ResolverDefect, { run, log }: DefectWriteOptions): boolean {
  const { title, comment } = resolverDefectText(defect);
  try {
    fileOrCommentOnClassRow({ title, comment, run });
    return true;
  } catch (error) {
    log(`resolver-defect: could not file ${resolverDefectKey(defect)} (${String((error as Error).message).split("\n", 1)[0]}); the next tick retries (#4386)\n`);
    return false;
  }
}

function fileOrCommentOnClassRow({ title, comment, run }: ClassRowFiling): void {
  const open = labelledRows({ label: RESOLVER_DEFECT_LABEL, state: "OPEN", select: "number", newest: 1, run });
  if (open.length > 0) {
    rows().commentOnRow({ number: open[0].number, body: comment, run });
  } else {
    rows().ensureLabel({ name: RESOLVER_DEFECT_LABEL, description: "A pull request the gate could not own although it names a live claimant", run });
    rows().fileLabelledRow({ title, label: RESOLVER_DEFECT_LABEL, body: comment, run });
  }
}
