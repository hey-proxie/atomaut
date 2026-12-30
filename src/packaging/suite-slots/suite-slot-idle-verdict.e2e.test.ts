/**
 * AN IDLE END SAYS IN THE RUN'S OWN OUTPUT THAT THE SLOT ENDED IT, AND WHICH TEST FILES HAD NOT FINISHED (HEY-577).
 *
 * Each case is a real `rstest run` of three files, one of which never ends, in a private slot directory with an idle time of seconds: run by itself, as its config takes the slot, and as the test stage of `check:changed`.
 */
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { needsProc } from "../../lib/test-runs/needs-proc.ts";
import { environment, freshIn, killAll } from "../slot-ceiling/slot-ceiling.test.support.ts";
import type { Ended } from "./suite-slot-idle-verdict.e2e.types.ts";

const moduleUrl = (path: string): string => pathToFileURL(fileURLToPath(new URL(path, import.meta.url))).href;
const MODULES = fileURLToPath(new URL("../../../node_modules", import.meta.url));
const IDLE_MS = 8000;

const scratch = temporaryDirectoryForFile("idle-verdict-");
const fresh = freshIn(scratch);
const started: ChildProcess[] = [];
after(() => killAll(started, scratch));

/** Three test files of which `c` never ends, under the toolchain's config; `held` is what the config does before the run, to take a slot. The worker of `c` outlives the slot's SIGTERM, which reaches it too: one that died first would leave `c` a failed result, and nothing unfinished to name. */
function checkout(held: string): string {
  const root = fresh("repo");
  symlinkSync(MODULES, join(root, "node_modules"));
  written(root, "package.json", JSON.stringify({ name: "fixture", type: "module" }));
  for (const name of ["a", "b"]) written(root, `src/${name}.test.ts`, `test("${name}", () => {});\n`);
  written(root, "src/c.test.ts", `test("c", () => { process.on("SIGTERM", () => {}); return new Promise(() => {}); }, 300_000);\n`);
  written(root, "scripts/rstest/rstest.config.ts", `import { fileURLToPath } from "node:url";
import { defineToolchainConfig } from "@hey-proxie/toolchain/rstest-config";
${held}
const root = fileURLToPath(new URL("../../", import.meta.url));
export default { ...defineToolchainConfig({ root, include: ["src/**/*.test.ts"] }), pool: { type: "forks", maxWorkers: 3 } };
`);
  return root;
}

function written(root: string, path: string, text: string): string {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

/** The budget variables give `check:changed` at least four workers whatever memory the host has, so the hung file never keeps another from running. */
/** Start `node` on `arguments_` in `root`, as a run of no slot and no rstest worker would be, and answer how it ended and everything it printed. */
async function ran(arguments_: readonly string[], root: string): Promise<Ended> {
  const environment_: NodeJS.ProcessEnv = { ...environment(fresh("slots")), CI: undefined, RSTEST_WORKER_ID: undefined, ATOMAUT_BUDGET_RUN: undefined, ATOMAUT_BUDGET_JOBS: "8", ATOMAUT_BUDGET_CORES: "8", AI_AGENT: undefined, CLAUDECODE: "1" };
  const child = spawn(process.execPath, [...arguments_], { cwd: root, env: environment_, stdio: ["ignore", "pipe", "pipe"], detached: true });
  started.push(child);
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { said += String(chunk); });
  const status = await new Promise<number | null>((done) => child.once("close", done));
  return { status, said };
}

const SLOT_SAYS_AND_VERDICT_NAMES = /used next to no CPU for 0m08s, so it is being ended[^\n]*the test files that had not finished are named in the run's VERDICT line below; no such line means the run is red\n[\s\S]*^VERDICT fail: 1 of 3 files has no result: src\/c\.test\.ts, ended by SIGTERM/m;

test("HEY-577: a run ended idle says so, then names the file that had not finished, and does not exit 0", { timeout: 120_000, skip: needsProc() }, async () => {
  const root = checkout(`import { holdSuiteSlot } from "${moduleUrl("../../suite-slots/suite-slot-hold-program.ts")}";
await holdSuiteSlot({ label: "idle verdict", pollMs: 20, idleMs: ${IDLE_MS}, graceMs: 20_000 });`);
  const { status, said } = await ran([join(MODULES, "@rstest/core/bin/rstest.js"), "run", "--config", "scripts/rstest/rstest.config.ts"], root);
  assert.match(said, SLOT_SAYS_AND_VERDICT_NAMES);
  assert.notEqual(status, 0);
});

test("HEY-577: a check:changed ended idle prints what its test stage said, the unfinished file named, and fails", { timeout: 120_000, skip: needsProc() }, async () => {
  const root = checkout("");
  const check = written(root, "check.mjs", `import { main } from "${moduleUrl("../../../scripts/check-changed/check-changed-program.ts")}";
import { stagesOf } from "${moduleUrl("../../../scripts/check-changed/stages.ts")}";
import { runStages } from "${moduleUrl("../../../scripts/check-changed/check-stages.ts")}";
const plan = { base: "0".repeat(40), changed: [], lint: { kind: "files", files: [] }, tests: { kind: "fallback", fallbacks: [{ path: "package.json", why: "a case" }] }, suite: 3 };
const tests = (root, planned) => stagesOf(root, planned).filter((stage) => stage.name === "tests").map(({ after, ...stage }) => stage);
const nothing = () => {};
process.exit(await main([], ${JSON.stringify(root)}, { acts: { plan: () => plan, tree: () => null, execute: (root, planned) => runStages(tests(root, planned)), seed: nothing, publish: nothing } }));
`);
  const slot = written(root, "slot.mjs", `import { runUnderSlot } from "${moduleUrl("../../suite-slots/suite-slots-program.ts")}";
process.exit(await runUnderSlot({ command: process.execPath, args: [${JSON.stringify(check)}], cwd: ${JSON.stringify(root)}, label: "idle verdict", pollMs: 20, idleMs: ${IDLE_MS}, graceMs: 20_000 }));
`);
  const { status, said } = await ran([slot], root);
  assert.match(said, SLOT_SAYS_AND_VERDICT_NAMES);
  assert.match(said, /^check:changed: FAILED: tests/m);
  assert.notEqual(status, 0);
});
