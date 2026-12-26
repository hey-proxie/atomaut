/**
 * The tests reach no network, no live log and no `gh`: the decisions and the merged diffs are fixtures.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads lines this file builds and, for the CLI, one temporary file; nothing here reaches `gh`, `herdr` or `git`
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { main } from "./route-accuracy-program.ts";

/**
 * The CLI, run as a process by absolute path, because the suite runs from the project's root and not from this package.
 */
const CLI = fileURLToPath(new URL("./route-accuracy.ts", import.meta.url));

test("the CLI with no provider decisions says so, and a log it cannot read is not that", async () => {
  const directory = temporaryDirectoryForFile("route-accuracy-");
  const empty = join(directory, "empty-decisions");
  writeFileSync(empty, "");
  const ran = await inProcess(asProgram(pathToFileURL(CLI), [`--log=${empty}`], () => main()), { ATOMAUT_HOST: "" });
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(ran.stdout.trim(), "no provider decisions in the log");
  const unreadable = spawnSync(process.execPath, [CLI, `--log=${directory}`], { encoding: "utf8" });
  assert.equal(unreadable.status, 2);
  assert.match(unreadable.stderr, /CANNOT READ: the decision log could not be read/);
});
