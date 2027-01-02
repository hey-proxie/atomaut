/** Cases 2 and 3: what a program is started with, and under which name. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { type Bench, goesOn, starts, verdict } from "./bench.ts";
import { HcError } from "./hc-error.ts";
import type { Program, Verdict } from "./index.types.ts";

const ARGUMENTS = ["two words", `a "double" and a 'single' quote`, "first line\nsecond line"];
const SIZE = { cols: 101, rows: 31 };

export async function start(bench: Bench): Promise<Verdict> {
  const marker = `marker-${process.pid}-${Date.now()}`;
  const program = await bench.run({ programArguments: ARGUMENTS, parameters: { env: { HC_CHECK_MARKER: marker }, size: SIZE } });
  const wrong = notAsAsked(program, { argv: ARGUMENTS, cwd: program.folder, marker, columns: SIZE.cols, rows: SIZE.rows });
  const kept = filesHolding(bench.core.root, marker);
  const value = kept.length === 0 ? "the env value is in no file or log of the core's folders" : `the env value is written in ${kept.join(", ")}`;
  if (wrong.length > 0) return verdict("stops us", `not as asked: ${wrong.join(", ")}; ${value}`);
  return verdict(kept.length === 0 ? "ok" : "differs", `argv, cwd, env, cols and rows arrived as asked; ${value}`);
}

/** What `program` reports it was started with that differs from `asked`. */
function notAsAsked(program: Program, asked: Record<string, unknown>): string[] {
  const report = JSON.parse(readFileSync(path.join(program.folder, "report.json"), "utf8")) as Record<string, unknown>;
  const differing = Object.entries(asked).filter(([key, value]) => JSON.stringify(report[key]) !== JSON.stringify(value));
  return differing.map(([key]) => `${key} ${JSON.stringify(report[key])}`);
}

/** The files of the core's state, runtime, config and home folders in `root` that hold `text`, each with its mode. */
function filesHolding(root: string, text: string): string[] {
  const holding = ["s", "r", "f", "h"].flatMap((folder) => filesIn(path.join(root, folder))).filter((file) => readFileSync(file).includes(text));
  return holding.map((file) => `${path.relative(root, file)} (mode ${(statSync(file).mode & 0o777).toString(8)})`);
}

function filesIn(folder: string): string[] {
  const entries = readdirSync(folder, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
}

export async function sameName(bench: Bench): Promise<Verdict> {
  const first = await bench.run({ parameters: { name: "twice" } });
  const refusal = await refusalOfSecond(bench);
  await goesOn(first);
  if (refusal === undefined) return verdict("stops us", "a second terminal.run under a live name was accepted");
  const isRefused = refusal === "name_taken" && starts(first) === 1;
  return verdict(isRefused ? "ok" : "stops us", `the second run is refused with ${refusal}`);
}

async function refusalOfSecond(bench: Bench): Promise<string | undefined> {
  try {
    await bench.run({ parameters: { name: "twice" } });
    return undefined;
  } catch (error) {
    return kindOf(error);
  }
}

function kindOf(error: unknown): string {
  if (error instanceof HcError) return error.kind;
  throw error;
}
