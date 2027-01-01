/**
 * One run of single tests in a sandbox: the tree's own rstest, with the held-out tests and the calibrated files put in place first, and a report read back from the trial's folder.
 */
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { singleQuoted } from "../../../lib/text/single-quoted.ts";
import type { Box, ReadyCase, TestAsk, Testing, TestOutcome } from "../run.types.ts";
import type { TestRun } from "./scoring.types.ts";
import { parseTestReport } from "./test-report.ts";
import { inWall } from "../wall.ts";

/** Where a case of atomaut keeps its runner's config, which a case must have to be scored by its tests. */
export const SUITE_CONFIG = "scripts/rstest/rstest.config.ts";

const REPORT_CONFIG = fileURLToPath(new URL("rstest-report.config.ts", import.meta.url));
/** A report past this is not read: the tree that wrote it is a builder's. */
const REPORT_BYTES = 256 * 1024 * 1024;

export const TESTING: Testing = {
  plan: ["pnpm", "run", "check:changed", "--", "--plan"],
  run: ["node", "node_modules/@rstest/core/bin/rstest.js", "run", "--config", REPORT_CONFIG],
  readable: [REPORT_CONFIG],
};

/**
 * Runs the test `files` of the tree in `place`, or its whole suite when none is named, with `workers` workers.
 * @param place the folder the tree is in
 * @param ready the case, whose held-out files are put over the tree first
 * @param ask the files, the workers and what starts the run
 */
export async function runTests(place: Box, ready: ReadyCase, ask: TestAsk): Promise<TestOutcome> {
  const { context } = ask;
  const testing = context.host.testing ?? TESTING;
  const report = join(place.box, "report.json");
  const environment = { ...place.wall.environment, EVAL_REPORT: report, EVAL_SUITE_CONFIG: join(place.tree, SUITE_CONFIG) };
  const wall = { ...place.wall, environment, readable: [...place.wall.readable, ...testing.readable, ready.heldOut], cwd: place.tree };
  const script = `rm -rf -- ${singleQuoted(report)} && ${overlayScript(ready)} && exec "$@"`;
  const command = ["/bin/sh", "-c", script, "tests", ...testing.run, `--pool.maxWorkers=${ask.workers}`, ...ask.files];
  const ran = await context.launch(inWall(wall, command, ready.input.trialMinutes * 60_000));
  return { run: reportAt(report, place.box), isTimedOut: ran.isTimedOut, output: `${ran.stdout}${ran.stderr}` };
}

/** Puts the `heldOut` files over the tree in the folder a script runs in, and removes the `removed` ones. */
export function overlayScript({ heldOut, removed }: ReadyCase): string {
  const removals = removed.map((path) => `rm -f -- ${singleQuoted(path)} && `).join("");
  return `${removals}cp -R --remove-destination ${singleQuoted(`${heldOut}/.`)} .`;
}

/** The report at `path`, or null. A link is not followed: the tree that wrote this folder is a builder's. A title that names the `box` reads the same in every box. */
function reportAt(path: string, box: string): TestRun | null {
  try {
    const found = lstatSync(path);
    return found.isFile() && found.size <= REPORT_BYTES ? parseTestReport(readFileSync(path, "utf8").replaceAll(box, "<box>")) : null;
  } catch {
    return null;
  }
}
