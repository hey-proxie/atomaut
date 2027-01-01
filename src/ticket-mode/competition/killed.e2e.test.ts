import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { leftIn, NO_SANDBOX, processesWith, SETTINGS, stageHost, stageWorld } from "./stage.test.support.ts";
import type { Condition } from "./stage.test.support.types.ts";
import { runStage } from "./stage.ts";

const MAIN = fileURLToPath(new URL("stage-main.ts", import.meta.url));

async function until(isSo: Condition): Promise<void> {
  while (!isSo()) await sleep(50);
}

test("HEY-641: the stage that follows a killed one ends what it left running and removes its folders", { skip: NO_SANDBOX, timeout: 280_000 }, async () => {
  const world = stageWorld();
  const marker = `sleep 4${process.pid}`;
  const home = join(world.root, "home");
  mkdirSync(home);
  const hostFile = join(world.root, "host.json");
  writeFileSync(hostFile, JSON.stringify({ clones: { widgets: world.clone }, stateDir: join(world.root, "state"), tickets: { competitive: { enabled: true, maxUsd: 1 } } }));
  const request = join(world.root, "request.json");
  writeFileSync(request, JSON.stringify(world.request));
  const stage = spawn(process.execPath, [MAIN, request, "--fake", `n=${process.pid}; sleep 4$n`], { env: { PATH: process.env.PATH, HOME: home, TMPDIR: world.temporary, ATOMAUT_HOST: hostFile }, stdio: "ignore" });
  await until(() => processesWith(marker).length > 0);
  stage.kill("SIGKILL");
  await once(stage, "exit");
  assert.equal(leftIn(world).length, 1, "the killed stage's work folder is still there");
  const said: string[] = [];
  const off = await runStage(world.request, stageHost(world, { log: (line) => { said.push(line); }, settings: () => ({ ...SETTINGS, enabled: false }) }));
  assert.equal(off.kind, "ordinary");
  assert.equal(said[0], "removed what the crashed run W-1 left");
  await until(() => processesWith(marker).length === 0);
  assert.deepEqual(leftIn(world), []);
});
