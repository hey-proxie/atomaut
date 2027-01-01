/**
 * The words of `atomaut eval run`, and the signals that cancel it.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import type { LazyRunHost, Writer } from "../command.types.ts";
import { runEvaluation } from "./run.ts";
import type { CancelHandler, Cancellable, RunOptions, Words } from "./run.types.ts";

export const RUN_USAGE = [
  "       atomaut eval run --baseline <ref> --candidate <ref> [--case <KEY>]... [--set development|holdout] [--hypothesis <text>]",
  "                        [--plan <plan.json>] [--repo <atomaut checkout>] [--jobs <n>] [--out <folder>] [--fake <shell script>]",
  "                        [--live --max-usd <n> [--model <model>] [--effort <effort>]]",
].join("\n");

const DEFAULT_PLAN = fileURLToPath(new URL("../default-plan.json", import.meta.url));
const SETS = ["development", "holdout"] as const;
const CANCELLING = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * Runs what `argv` asks, ending it and removing what it made on Ctrl-C or a termination.
 * @param argv what follows `eval run`
 * @param hostOf builds what the run reads and runs with, once its words are read
 * @param write where the report is printed
 */
export async function runCommand(argv: readonly string[], hostOf: LazyRunHost, write: Writer): Promise<number> {
  const options = runOptions(argv, process.env);
  const host = await hostOf();
  return untilCancelled((cancelled) => runEvaluation(options, host, { write, cancelled }));
}

/**
 * The run `argv` asks for. `--jobs` is held to the cores of the `atomaut budget run` the command is started under, and is 1 under none. THROWS on words it does not know.
 * @param argv what follows `eval run`
 * @param environment the command's environment
 */
export function runOptions(argv: readonly string[], environment: Readonly<Record<string, string | undefined>>): RunOptions {
  const words = wordsOf(argv);
  return {
    ...versionsAndCases(words), ...builderOf(words), plan: words.plan ?? DEFAULT_PLAN, repo: pathOrNull(words.repo), out: pathOrNull(words.out),
    jobs: jobsOf(words.jobs, environment.ATOMAUT_BUDGET_JOBS),
  };
}

/** The words of `argv`, by name. THROWS on one that is not known. */
function wordsOf(argv: readonly string[]): Words {
  const text = { type: "string" } as const;
  return parseArgs({
    args: [...argv], allowPositionals: false,
    options: {
      baseline: text, candidate: text, case: { type: "string", multiple: true }, set: text, hypothesis: text, plan: text, repo: text, out: text,
      jobs: text, fake: text, live: { type: "boolean" }, "max-usd": text, model: text, effort: text,
    },
  }).values;
}

/** What the run compares, on what, from the `words` of the command. */
function versionsAndCases(words: Words): Pick<RunOptions, "baseline" | "candidate" | "cases" | "set" | "hypothesis"> {
  const { baseline, candidate, set } = words;
  if (baseline === undefined || candidate === undefined) throw new Error("run needs --baseline and --candidate");
  if (set !== undefined && !SETS.includes(set as (typeof SETS)[number])) throw new Error("--set is development or holdout");
  return { baseline, candidate, cases: words.case ?? [], set: (set ?? null) as RunOptions["set"], hypothesis: words.hypothesis?.trim() || null };
}

/** The builder of the run, from the `words` of the command: a fake one unless it says `--live`. */
function builderOf(words: Words): Pick<RunOptions, "fake" | "isLive" | "maxUsd" | "model" | "effort"> {
  const isLive = words.live === true;
  if (isLive && words.fake !== undefined) throw new Error("--fake and --live are two builders: name one");
  return { fake: words.fake ?? "true", isLive, maxUsd: dollarsOf(words["max-usd"]), model: words.model ?? null, effort: words.effort ?? null };
}

const pathOrNull = (path: string | undefined): string | null => (path === undefined ? null : resolve(path));

/** The jobs at a time: the `asked` number, never more than the cores `leased` from the budget. */
export function jobsOf(asked: string | undefined, leased: string | undefined): number {
  const cores = Number(leased) >= 1 ? Math.floor(Number(leased)) : null;
  if (asked === undefined) return cores ?? 1;
  const jobs = Number(asked);
  if (!Number.isSafeInteger(jobs) || jobs < 1) throw new Error("--jobs is a whole number from 1");
  return Math.min(jobs, cores ?? jobs);
}

/** The dollar cap `text` states, or null for none. */
function dollarsOf(text: string | undefined): number | null {
  if (text === undefined) return null;
  const dollars = Number(text);
  if (!(dollars > 0 && Number.isFinite(dollars))) throw new Error("--max-usd is a number above 0");
  return dollars;
}

/** The exit code of what `start` runs. Until it ends, Ctrl-C or a termination aborts the signal it is given; then the signals are the process's own again. */
export async function untilCancelled(start: Cancellable): Promise<number> {
  const cancel = new AbortController();
  const onSignal = () => cancel.abort();
  for (const signal of CANCELLING) process.on(signal, onSignal);
  return untilDone(start(cancel.signal), onSignal);
}

/** The exit code of `run`, after which its cancelling signals, which call `onSignal`, are the process's own again. */
async function untilDone(run: Promise<number>, onSignal: CancelHandler): Promise<number> {
  try {
    return await run;
  } finally {
    for (const signal of CANCELLING) process.off(signal, onSignal);
  }
}
