/**
 * The host tests of one group (HEY-474): `node scripts/host-tests/host-tests.ts --group <name> (--all | --base <ref> | --files <a,b>) [--choose-only]`.
 * It runs them on a throwaway CI runner: they make units, fill memory and get processes killed.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { buildImporterMap, loadSources } from "../rstest/import-graph.ts";
import { chooseFiles, hostOnlyReached } from "./choose.ts";
import { GROUPS, isGroupName } from "./groups.ts";
import type { GroupName } from "./groups.types.ts";
import type { FileRun, TestEvent } from "./judge.types.ts";
import { readListings } from "./leftovers.ts";
import { runGroup } from "./run.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const REPORTER = join(import.meta.dirname, "reporter.ts");

const gitLines = (arguments_: readonly string[]): string[] => execFileSync("git", [...arguments_], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter((line) => line !== "");

const eventsIn = (path: string): TestEvent[] => (existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as TestEvent) : []);

function main(): void {
  const { values } = parseArgs({ options: { group: { type: "string" }, base: { type: "string" }, all: { type: "boolean" }, "choose-only": { type: "boolean" }, files: { type: "string" } } });
  const group = values.group ?? "";
  if (!isGroupName(group)) throw new Error(`--group is one of ${Object.keys(GROUPS).join(", ")}`);
  const files = values.files?.split(",") ?? (values.all === true ? [...GROUPS[group]] : chosenSince(values.base ?? "origin/main", group));
  if (values["choose-only"] === true) {
    for (const file of files) console.log(file);
    return;
  }
  const since = Math.floor(Date.now() / 1000);
  if (!runGroup({ files, runFile, readListings: () => readListings(since), say: (line) => console.log(line) })) process.exitCode = 1;
}

/** The files of `group` the change since `base` reaches, saying on stderr those CI cannot run. */
function chosenSince(base: string, group: GroupName): string[] {
  const sources = loadSources(ROOT, gitLines(["ls-files", "*.ts", "*.tsx", "*.mjs", "*.js"]));
  const input = { changed: gitLines(["diff", "--name-only", "--no-renames", base, "HEAD"]), sources, importers: buildImporterMap(ROOT, sources) };
  for (const line of hostOnlyReached(input)) process.stderr.write(`::warning::${line}\n`);
  return chooseFiles(group, input);
}

/** `file` run by the documented command, with its report on the console and its events read back. */
function runFile(file: string): FileRun {
  const scratch = mkdtempSync(join(tmpdir(), "host-tests-"));
  try {
    return runReportedTo(join(scratch, "events"), file);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Runs `file`, with its events written to the file `events`. */
function runReportedTo(events: string, file: string): FileRun {
  const reporters = ["--test-reporter=spec", "--test-reporter-destination=stdout", `--test-reporter=${REPORTER}`, `--test-reporter-destination=${events}`];
  console.log(`== ${file}`);
  const { status } = spawnSync(process.execPath, ["--import", "./src/test-host/test-host-setup.ts", "--test", ...reporters, file], { cwd: ROOT, stdio: "inherit", env: { ...process.env, ATOMAUT_HOST_TESTS: "1" } });
  return { file: resolve(ROOT, file), status, events: eventsIn(events) };
}

if (import.meta.main) main();
