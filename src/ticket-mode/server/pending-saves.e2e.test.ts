/** HEY-490: a board that is stopped or restarted saves what is waiting, and one killed half way through a save leaves the old file whole. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const STOPPED = fileURLToPath(new URL("./pending-saves.test.support.ts", import.meta.url));
const WRITER = new URL("../../lib/state-files/kept-writes.ts", import.meta.url).href;
/** More than a pipe holds, so a write into one that is not read on stops half way. */
const BIG = 1024 * 1024;

test("HEY-490: a board stopped by SIGTERM, as a stop or an update's restart sends it, saves all that waits, what is asked while it stops included", { timeout: 30_000 }, async () => {
  const directory = temporaryDirectory("pending-saves-");
  const [status] = await once(spawn(process.execPath, [STOPPED, directory, "stopping"]), "exit");
  assert.equal(status, 143);
  for (const name of ["running.json", "closing.json", "exiting.json"]) assert.equal(readFileSync(join(directory, name), "utf8"), `${name} saved`);
});

test("HEY-490: a board stopped while it is still starting saves what waits", { timeout: 30_000 }, async () => {
  const directory = temporaryDirectory("pending-saves-");
  const [status] = await once(spawn(process.execPath, [STOPPED, directory, "starting"]), "exit");
  assert.equal(status, 143);
  assert.equal(readFileSync(join(directory, "starting.json"), "utf8"), "starting.json saved");
});

test("HEY-490: a board killed half way through a save leaves the old file whole", { timeout: 30_000 }, async () => {
  const path = join(temporaryDirectory("pending-saves-"), "state.json");
  writeFileSync(path, "kept before");
  execFileSync("mkfifo", [`${path}.next`]);
  const script = `import { startBackgroundWrites, writeKept } from ${JSON.stringify(WRITER)};\nstartBackgroundWrites(() => {});\nawait writeKept(${JSON.stringify(path)}, "x".repeat(${BIG}));`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script]);
  const half = await open(`${path}.next`, "r");
  const { bytesRead } = await half.read(Buffer.alloc(1024), 0, 1024);
  child.kill("SIGKILL");
  await once(child, "exit");
  await half.close();
  assert.ok(bytesRead > 0 && bytesRead < BIG, "the save had begun and was not done");
  assert.equal(readFileSync(path, "utf8"), "kept before");
});
