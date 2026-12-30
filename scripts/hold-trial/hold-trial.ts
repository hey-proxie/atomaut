#!/usr/bin/env node
/**
 * The hold trial (HEY-490): how long the board thread of a tree is held when each synchronous file and SQLite call takes 5 ms more.
 *
 * `atomaut budget run --name=hold-trial -- node scripts/hold-trial/hold-trial.ts [--tree <checkout>] [--seconds 60]`
 *
 * `--tree` is the checkout whose board is started, this one by default, so that a merge base and a branch are measured by the same trial. It exits 2 when it could not measure.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { BOARD_KEY, CHECKOUT, throwaway } from "../loop/loop-load-stand-ins.ts";
import type { Kept, Paths, Report, Trial } from "./hold-trial.types.ts";
import type { Board, Running } from "./process.types.ts";
import { requireSandbox, sandboxArguments } from "./sandbox.ts";
import { writeState } from "./state.ts";

const PORT = 18_471;
const UI_PORT = 18_472;
const SECONDS = 60;
const START_WAIT_MS = 120_000;
const SITE_MS = 200;
const OUTPUT_KEPT = 4000;
const SELF = fileURLToPath(import.meta.url);
const PRELOAD = new URL("preload.ts", import.meta.url).href;

const sleep = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });

async function inside(trial: Trial): Promise<void> {
  requireSandbox(CHECKOUT);
  mkdirSync(join(trial.work, "home"), { recursive: true });
  process.stdout.write(table(await measure(trial)));
}

/** Starts the tree's board of `trial` on the state, arms the delay once it answers, and gives the preload's last report after `seconds`. */
async function measure(trial: Trial): Promise<Report> {
  const { env } = await throwaway({ dir: trial.work, port: PORT, uiPort: UI_PORT, hold: { kind: "sleep" }, boardHold: null, quiet: false });
  await writeState(trial.tree, trial.work);
  return watched(trial, env);
}

/**
 * The report of the board a trial starts, whose output is kept in the trial's folder.
 * @param trial the run
 * @param trial.tree the checkout under trial
 * @param trial.work the trial's folder
 * @param trial.seconds how long the delay is armed
 * @param environment the board's environment
 */
async function watched({ tree, work, seconds }: Trial, environment: NodeJS.ProcessEnv): Promise<Report> {
  const paths = { arm: join(work, "armed"), report: join(work, "report.json") };
  const board = startBoard(tree, environment, paths);
  const output = outputOf(board);
  try {
    return await reportAfter({ board, output, paths, seconds });
  } finally {
    writeFileSync(join(work, "board.log"), output.text);
    board.kill("SIGKILL");
  }
}

function startBoard(tree: string, environment: NodeJS.ProcessEnv, { arm, report }: Paths): Board {
  const loaded = { ...environment, NODE_OPTIONS: `${environment.NODE_OPTIONS ?? ""} --import=${PRELOAD}`, HOLD_TRIAL_ARM: arm, HOLD_TRIAL_REPORT: report };
  return spawn(process.execPath, [join(tree, "src", "bin.ts"), "ticket:serve"], { env: loaded, stdio: ["ignore", "pipe", "pipe"] });
}

function outputOf(board: Board): Kept {
  const kept = { text: "" };
  const keep = (chunk: Buffer) => { kept.text = `${kept.text}${chunk.toString()}`; };
  board.stdout.on("data", keep);
  board.stderr.on("data", keep);
  return kept;
}

async function reportAfter({ board, output, paths, seconds }: Running): Promise<Report> {
  await untilAnswered(board, output);
  writeFileSync(paths.arm, "");
  await sleep(seconds * 1000);
  if (board.exitCode !== null) throw new Error(`the board ended: ${output.text.slice(-OUTPUT_KEPT)}`);
  return JSON.parse(readFileSync(paths.report, "utf8")) as Report;
}

async function untilAnswered(board: Board, output: Readonly<Kept>): Promise<void> {
  const until = Date.now() + START_WAIT_MS;
  while (!(await answers())) {
    if (board.exitCode !== null || Date.now() > until) throw new Error(`the board did not answer: ${output.text.slice(-OUTPUT_KEPT)}`);
    await sleep(200);
  }
}

async function answers(): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${PORT}/api/health`, { headers: { "x-ticket-token": BOARD_KEY }, signal: AbortSignal.timeout(2000) });
    return true;
  } catch {
    return false;
  }
}

function table({ longestMs, holdsOverSecond, sites }: Report): string {
  const over = Object.entries(sites).filter(([, site]) => site.worstMs > SITE_MS).toSorted(([, a], [, b]) => b.worstMs - a.worstMs);
  const rows = over.map(([name, site]) => `| \`${name}\` | ${Math.round(site.worstMs)} | ${site.worstCalls} | ${site.calls} |`);
  return [`longest hold: ${longestMs} ms`, `holds over 1 s: ${holdsOverSecond}`, "", "| Call site (over 200 ms in one turn) | Worst turn, ms | Calls in it | Calls in all |", "| --- | --- | --- | --- |", ...rows, ""].join("\n");
}

function outside(tree: string, seconds: number): number {
  const work = mkdtempSync(join(tmpdir(), "hold-trial-"));
  const trial = { tree, work, seconds };
  const run = spawnSync("bwrap", [...sandboxArguments(trial, CHECKOUT), process.execPath, SELF, "--work", work, "--tree", tree, "--seconds", String(seconds)], { stdio: "inherit" });
  if (run.status === 0) rmSync(work, { recursive: true, force: true });
  else process.stderr.write(`hold-trial: it could not measure; its folder is kept in ${work}${run.error === undefined ? "" : `: ${run.error.message}`}\n`);
  return run.status === 0 ? 0 : 2;
}

const { values } = parseArgs({ options: { tree: { type: "string", default: CHECKOUT }, seconds: { type: "string", default: String(SECONDS) }, work: { type: "string" } } });
const tree = resolve(values.tree);
if (values.work === undefined) process.exitCode = outside(tree, Number(values.seconds));
else {
  await inside({ tree, work: values.work, seconds: Number(values.seconds) });
  process.exit(0);
}
