import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { commandProgram } from "../command-program.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import * as unpark from "../queue/unpark-satisfied.ts";
import type { TickRefusal } from "./owned-worktree.types.ts";

test("(#4202) no tree to run from is a refusal the row is routed with, never a throw that leaves a plain backlog row", () => {
  assert.deepEqual(unpark.promoteViaModule(7, () => ({ refusal: "disk full" })), { ok: false, refusal: "the tick has no linked worktree to run `row-file --promote=7` from: disk full" });
});

/** Written as a relative path, so that `check:changed` reads it as an edge and runs the pin below when the script changes. */
const CHILDREN = ["../commands/row-file-cli.ts"];

test("(#4202) a directory that is not a worktree of the checkout is never touched: git is asked nothing that writes there", () => {
  const asked: string[] = [];
  const git = (commandArguments: string[]) => (asked.push(commandArguments.join(" ")), { status: 0, output: commandArguments[0] === "rev-parse" ? "/c/agent-org" : "worktree /c/agent-org" });
  const refused = unpark.tickWorktree({ git, exists: () => true, codeDir: "/c/agent-org" });
  assert.match((refused as TickRefusal).refusal, /exists and is not a worktree of/);
  assert.deepEqual(asked, ["rev-parse --show-toplevel", "rev-parse HEAD", "worktree prune", "worktree list --porcelain"]);
});

test("(#4202) PIN: every script the unpark pass starts that carries a launch guard is run with a working directory of its own -- the list, from the source", () => {
  const source = new URL("../", import.meta.url);
  const read = (f: string) => readFileSync(new URL(f, source), "utf8");
  const sourceRoot = fileURLToPath(source);
  const byPath = (f: string) => read(f).matchAll(/new URL\("(?:\.\/|\.\.\/)([a-z/-]+\.ts)", import\.meta\.url\)/g).map((m) => m[1]).toArray();
  const byCommand = (f: string) => read(f).matchAll(/commandProgram\("([a-z:-]+)"\)/g).map((m) => relative(sourceRoot, commandProgram(m[1]))).toArray();
  const starter = "./queue/unpark-satisfied.ts";
  const children = [...new Set([...byPath(starter), ...byCommand(starter)])].toSorted(compareCodeUnits);
  const programOf = (script: string) => read(`./${script}`).matchAll(/from "([^"]+)"/g).map((m) => readFileSync(new URL(m[1], new URL(`./${script}`, source)), "utf8")).toArray().join("\n");
  const guarded = children.filter((c) => /\blaunchGate\(/.test(programOf(c)));
  assert.deepEqual(children.map((child) => `../${child}`), CHILDREN);
  assert.deepEqual(guarded, ["commands/row-file-cli.ts"], "a new guarded child needs the owned worktree too: add it here and run it from tickWorktree()");
  assert.match(read("./queue/unpark-satisfied.ts"), /spawnSync\(process\.execPath, \[ROW_FILE_ENTRY[^\n]*cwd: launch\.dir/, "row-file is spawned from the owned worktree");
});
