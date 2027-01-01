/** HEY-661: a test run lays its host and leaves its session's memory folder, so a folder a test removes leaves no link in TMPDIR */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { memoryEnvironment } from "../ticket-mode/memory-folder/environment.ts";
import { installPreload } from "../ticket-mode/memory-folder/place.ts";
import type { FolderPlan } from "../ticket-mode/memory-folder/preload.types.ts";

const SETUP = fileURLToPath(new URL("test-host-setup.ts", import.meta.url));
/** Makes and removes a folder in TMPDIR, and says where it was made and what is left of its name there. */
const SCRIPT = `import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
const made = mkdtempSync(join(tmpdir(), "kept-"));
rmSync(made, { recursive: true });
console.log(JSON.stringify({ madeIn: dirname(made), left: readdirSync(tmpdir()).filter((name) => name === basename(made)).length }));`;

/** Why the preload, installed from this tree, would keep to the drive here. */
const preloadDirectory = dirname(installPreload(temporaryDirectory("session-memory-reads-")));
const { liveReads, roomRefusal } = createRequire(import.meta.url)(join(preloadDirectory, "preload", "folder-plan.cjs")) as FolderPlan;
const refusal = existsSync("/dev/shm") ? roomRefusal("/dev/shm", liveReads) : "no /dev/shm here";

/** A test runner's process in a session with a memory folder, on a host no test run has laid, started with `imports`. */
function runInSession(imports: readonly string[]): unknown {
  const temporary = temporaryDirectory("session-memory-");
  const base = temporaryDirectory("atomaut-test-", "/dev/shm");
  after(() => rmSync(base, { recursive: true, force: true }));
  const folder = join(base, "run-t-HEY-1");
  mkdirSync(folder);
  const preload = installPreload(temporaryDirectory("session-memory-state-"));
  const script = join(temporaryDirectory("session-memory-script-"), "script.mjs");
  writeFileSync(script, SCRIPT);
  const env = { PATH: process.env.PATH ?? "", HOME: temporaryDirectory("session-memory-home-"), TMPDIR: temporary, NODE_TEST_CONTEXT: "child-v8",
    ...memoryEnvironment({ place: { base, preload }, name: "run-t-HEY-1", temporaryDirectory: temporary, nodeOptions: undefined }) };
  const ran = spawnSync(process.execPath, [...imports, script], { env, encoding: "utf8", timeout: 60_000 });
  assert.equal(ran.status, 0, ran.stderr);
  const { madeIn, left } = JSON.parse(ran.stdout) as Readonly<{ madeIn: string; left: number }>;
  return { madeInMemory: madeIn === folder, madeInTemporary: madeIn === temporary, left };
}

test("HEY-661: a test run in a session with a memory folder makes its folders in TMPDIR, and a removed one leaves nothing there", { skip: refusal ?? false }, () => {
  assert.deepEqual(runInSession([]), { madeInMemory: true, madeInTemporary: false, left: 1 }, "CONTROL: with no test host, the folder goes to memory and its link stays");
  assert.deepEqual(runInSession(["--import", SETUP]), { madeInMemory: false, madeInTemporary: true, left: 0 });
});
