// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `unpark-satisfied.ts` reaches GitHub only through the `UnparkIo` it is given or the code host's rows; every one this file builds is a fake over an in-memory world, so nothing here writes a row (a11ign/a11ign#4050) a11ign/a11ign#4050: a parked row whose EVERY condition is true is un-parked on the tick, to `ready` or to `backlog` + `answer:product-manager`.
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

/** Written as relative paths, so that `check:changed` reads each as an edge and runs the pin below when one of these scripts changes. */
/** The gate names its own entry to read its flags from: it starts no second gate, so the entry is no child of it. */
const GATE_ENTRY = "work-gate.ts";
const GATE_CHILDREN = ["../commands/host-units-cli.ts", "../commands/row-file-cli.ts", "../update-primary.ts"];

test("(#4202) a directory that is not a worktree of the checkout is never touched: git is asked nothing that writes there", () => {
  const asked: string[] = [];
  const git = (commandArguments: string[]) => (asked.push(commandArguments.join(" ")), { status: 0, output: commandArguments[0] === "rev-parse" ? "/c/agent-org" : "worktree /c/agent-org" });
  const refused = unpark.tickWorktree({ git, exists: () => true, codeDir: "/c/agent-org" });
  assert.match((refused as TickRefusal).refusal, /exists and is not a worktree of/);
  assert.deepEqual(asked, ["rev-parse --show-toplevel", "rev-parse HEAD", "worktree prune", "worktree list --porcelain"]);
});

test("(#4202) PIN: every script the gate starts that carries a launch guard is run with a working directory of its own -- the list, from the source", () => {
  const source = new URL("../", import.meta.url);
  const read = (f: string) => readFileSync(new URL(f, source), "utf8");
  const sourceRoot = fileURLToPath(source);
  const byPath = (f: string) => read(f).matchAll(/new URL\("(?:\.\/|\.\.\/)([a-z/-]+\.ts)", import\.meta\.url\)/g).map((m) => m[1]).toArray();
  const byCommand = (f: string) => read(f).matchAll(/commandProgram\("([a-z:-]+)"\)/g).map((m) => relative(sourceRoot, commandProgram(m[1]))).toArray();
  const starters = ["./work-gate-program.ts", "./queue/unpark-satisfied.ts", "./work-gate/tick/tick-decisions-and-flags.ts"];
  const children = [...new Set(starters.flatMap((f) => [...byPath(f), ...byCommand(f)]))].filter((script) => script !== GATE_ENTRY).toSorted(compareCodeUnits);
  const programOf = (script: string) => read(`./${script}`).matchAll(/from "([^"]+)"/g).map((m) => readFileSync(new URL(m[1], new URL(`./${script}`, source)), "utf8")).toArray().join("\n");
  const guarded = children.filter((c) => /\blaunchGate\(/.test(programOf(c)));
  assert.deepEqual(children.map((child) => `../${child}`), GATE_CHILDREN);
  assert.deepEqual(guarded, ["commands/row-file-cli.ts"], "a new guarded child needs the owned worktree too: add it here and run it from tickWorktree()");
  assert.match(read("./queue/unpark-satisfied.ts"), /spawnSync\(process\.execPath, \[ROW_FILE_ENTRY[^\n]*cwd: launch\.dir/, "row-file is spawned from the owned worktree");
});
