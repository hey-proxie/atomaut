// @ts-check
/**
 * module: the worker eval (A11-431) -- replays merged tickets through a headless worker with the current brief, model and effort, and scores what it made
 *
 * FOR EACH TICKET OF A SET (`run-eval/set.ts`) it makes a throwaway clone at the ticket's base sha (`run-eval/sandbox.ts`), writes the brief the board would write today
 * (`run-eval/worker.ts`), runs the worker headlessly with nothing able to leave the machine, and scores the tree the worker left:
 * - TESTS: whether the entry's test command passes in it (the atomaut default is `check:changed`, against the base sha as `origin/main`);
 * - VERDICT: the reviewer's, offline, as `review-eval.ts` asks it (the reviewer's model and effort, the `row-review` skill, a read-only sandbox), with the ticket as the spec;
 * - SIMILARITY and OUTSIDE: how close the worker's diff is to the merged pull request's, and the files it touched that the merged one did not (`run-eval/diff-score.ts`);
 * - TOKENS and WALL TIME of the worker's run.
 * Tests and the verdict come first in the table: similarity is a weak signal (the plan).
 *
 * A STEP THAT FAILS IS A SCORE, NEVER A SKIP: a ticket whose clone, worker, tests or review failed keeps a row, with what failed in its note, and counts against the totals.
 *
 * A RUN IS STORED by its set, the sha it ran from and the config key it set (`run-eval/store.ts`), and `compare` prints two stored runs side by side (`run-eval/compare.ts`). A
 * run may turn one switch of the host file on or off (`run-eval/key.ts`), and it stops before the next ticket once its tokens reach `tickets.evalTokenCap` (the epic's spend, Q4).
 * With `tickets.localReview` on, each ticket also keeps how many pre-PR reviews its worker ran and their tokens (`run-eval/local-review.ts`), and `bar` sets an off run against an on run
 * by the epic's bar for that key (`run-eval/pre-review-bar.ts`, A11-440).
 *
 * NO `gh`, `git`, `claude` OR `codex` CALL IS MADE IN THIS FILE: they are `RunEvalDependencies`, supplied by `scripts/evals/run-eval.ts`, and the tests hand in fakes.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { askedRun } from "../run-eval/asked-run.ts";
import { refuse } from "../run-eval/command-line.ts";
import { report } from "../run-eval/score-table.ts";
import type { TicketResult } from "../run-eval/score-table.types.ts";
import type { EvalEntry } from "../run-eval/set.types.ts";
import { setNameOf, storeRun } from "../run-eval/store.ts";
import { evaluateTicket } from "../run-eval/ticket-evaluation.ts";
import type { Defaults, MainSetup, RunEvalDependencies, RunOptions, SetResult, SetWork } from "./run-eval.types.ts";
export { setFile, SETS_DIR } from "../run-eval/asked-run.ts";
export type { StoreOptions } from "../run-eval/asked-run.types.ts";
export { parseArguments as parseArgs, USAGE } from "../run-eval/command-line.ts";
export { report, stoppedLine } from "../run-eval/score-table.ts";
export type { Scores, TicketResult } from "../run-eval/score-table.types.ts";

/**
 * The command. Returns the exit code: 0 when every ticket ran (whatever it scored), 1 when the token cap stopped the run, 2 a refusal. `defaults` are the board's saved model and
 * effort. A run of the whole set is stored by its set, sha and key; one with `--only` is not, since it would stand for the set. A run already stored is refused unless `--replace`,
 * before any ticket starts, so a second run is never spent by accident.
 * @param argv the command line's arguments
 * @param dependencies what the eval reads and runs
 * @param setup the board's saved model and effort, the directories, the store, the key's schema and the output streams
 */
export async function main(argv: readonly string[], dependencies: RunEvalDependencies, setup: MainSetup): Promise<number> {
  const { defaults, out = (text: string) => process.stdout.write(text), err: error = (text: string) => process.stderr.write(text), workDir, store } = setup;
  const asked = askedRun(argv, setup);
  if (typeof asked === "string") return refuse(error, asked);
  const run = runOptionsOf(asked.options, defaults, workDir);
  const { results, stopped } = await runSet({ chosen: asked.chosen, deps: dependencies, run, tokenCap: store.tokenCap });
  out(report(results, { ...run, set: asked.name, key: asked.key ?? undefined, stopped: stopped ?? undefined }));
  out(asked.only === undefined ? `stored at ${storeRun(store.resultsDir, { v: 1, set: setNameOf(asked.name), ...store.revision, key: asked.key, model: run.model, effort: run.effort, at: dependencies.now(), stopped, results })}\n` : "not stored: --only runs part of the set\n");
  return stopped === null ? 0 : 1;
}

/**
 * The run's model and effort -- what `--model` and `--effort` name, else the board's saved defaults -- and the directory its throwaway folders are made under:
 * `--work-dir` when it is given, else the system's temporary directory. PURE.
 * @param options the parsed arguments
 * @param defaults the board's saved model and effort
 * @param workDirectory the directory the caller asked for, or `undefined` for the system's temporary directory
 */
function runOptionsOf(options: ReadonlyMap<string, string>, defaults: Defaults, workDirectory: string | undefined): RunOptions {
  return { model: options.get("model") ?? defaults.model, effort: options.get("effort") ?? defaults.effort, workDir: workDirectory ?? mkdtempSync(join(tmpdir(), "run-eval-")) };
}

/**
 * The tickets of `chosen` worked in order until the token cap is reached before the next would start. Unknown tokens count as none, and the report says how many were unknown.
 * @param work the tickets and what works them
 */
async function runSet(work: SetWork): Promise<SetResult> {
  const { chosen, tokenCap } = work;
  const results: TicketResult[] = [];
  let spent = 0;
  for (const [at, entry] of chosen.entries()) {
    if (spent >= tokenCap) return { results, stopped: { ran: at, of: chosen.length, tokens: spent, cap: tokenCap, notStarted: chosen.slice(at).map(({ ticket }) => ticket) } };
    spent += await workOne(results, entry, work);
  }
  return { results, stopped: null };
}

/**
 * Works one ticket, keeps its result with the others, and returns the tokens it spent.
 * @param results the results so far, which this ticket's is added to
 * @param entry the ticket to work
 * @param work the tickets and what works them
 */
async function workOne(results: TicketResult[], entry: EvalEntry, work: SetWork): Promise<number> {
  const result = await evaluateTicket(entry, work.deps, work.run);
  results.push(result);
  return result.scores.tokens ?? 0;
}
