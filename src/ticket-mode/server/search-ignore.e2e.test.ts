// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a temporary directory; `rg` is run only when it is on PATH
/**
 * HEY-159: the written block, read by a real `rg`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { liveIgnoreSeams, writeSearchIgnores } from "./search-ignore.ts";
import { layout } from "./search-ignore.test.support.ts";

const hasRg = spawnSync("rg", ["--version"]).status === 0;

test("HEY-159: rg skips a repository's results folder and still lists one deeper in a source tree", { skip: !hasRg }, () => {
  const { directory, settings } = layout();
  const files = ["wt/HEY-1/repo/results/x.html", "wt/HEY-1/repo/src/results/y.ts", "wt/HEY-1/repo/src/z.ts", "wt/HEY-1/repo/dump.har", "repos/a/captures/c.html", "repos/a/src/d.ts"];
  for (const file of files) { mkdirSync(join(directory, file, ".."), { recursive: true }); writeFileSync(join(directory, file), "foresay\n"); }
  writeSearchIgnores(settings, liveIgnoreSeams(() => {}));
  const listed = (folder: string) => spawnSync("rg", ["--files"], { cwd: join(directory, folder), encoding: "utf8" }).stdout.split("\n").filter((line) => line !== "" && !line.endsWith("ignore")).toSorted(compareCodeUnits);
  assert.deepEqual(listed("wt"), ["HEY-1/repo/src/results/y.ts", "HEY-1/repo/src/z.ts"]);
  assert.deepEqual(listed("repos"), ["a/src/d.ts"]);
});
