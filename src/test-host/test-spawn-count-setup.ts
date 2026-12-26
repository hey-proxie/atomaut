/**
 * The rstest setupFile of the spawn limit: in a run that counts, this test file's worker, and every node process it starts, record each program they start under the file's name.
 *
 * THE PATCH IS LOADED BY NODE'S OWN `require`, AND THIS FILE IMPORTS NOTHING THAT IMPORTS `child_process`: rstest gives a bundled `import` of a built-in a copy of it, so a copy taken before the
 * patch would start programs nothing counts. A SEPARATE FILE FROM `test-spawn-limit.ts` because a setup file's work happens on import. The count file is handed on in the preload's own URL, so a
 * test sees no new variable. A nested rstest run has a run root of its own, which `ATOMAUT_SPAWN_LIMIT` does not name, so what it starts stays counted to the file that started it.
 */
import { expect } from "@rstest/core";
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fileDirectoryName, RUN_ROOT_ENV } from "./private-temporary.ts";
import type { Counter } from "./test-spawn-count-setup.types.ts";

/** An earlier file of this worker left its own preload in `NODE_OPTIONS`; only one may count. */
const EARLIER = /\s*--import=\S*test-spawn-count-preload\.ts\S*/g;

const preload = new URL("./test-spawn-count-preload.ts", import.meta.url);
const counter = createRequire(preload)(fileURLToPath(preload)) as Counter;

function countThisFile(runRoot: string, testPath: string): void {
  const file = join(counter.countsDirectory(runRoot), fileDirectoryName(testPath, process.cwd()));
  appendFileSync(file, "");
  counter.countSpawnsInto(file);
  const counting = new URL(preload);
  counting.searchParams.set("into", file);
  process.env.NODE_OPTIONS = `${(process.env.NODE_OPTIONS ?? "").replaceAll(EARLIER, "")} --import=${counting.href}`.trim();
}

const { testPath } = expect.getState();
const runRoot = process.env[RUN_ROOT_ENV];
if (testPath && runRoot && process.env[counter.SPAWN_LIMIT_ENV] === runRoot) countThisFile(runRoot, testPath);
