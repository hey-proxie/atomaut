/**
 * HEY-67: the throwaway instance's host passes the start-up check of the `gh` wrapper, so that its output holds no refusal to mistake for the cause of a failed start.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { createWrapper } from "../../../plugins/github/wrapper.ts";
import { memoryBaseIn, removeEmptyMemoryBase, throwaway } from "../../../scripts/loop/loop-load-stand-ins.ts";
import { controlsOf } from "../../../scripts/loop-load-program/instance.ts";
import { parseHostConfig } from "../../host/host-config.ts";
import { startupGhWrapper } from "../../host-units/gh-wrapper-and-notes/wrapper-start-up.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { BASE_ENV, privateBase } from "../../test-host/private-temporary.ts";
import { accountMemoryBase } from "../memory-folder/place.ts";
import { LEGACY_TMP_ROOT_ENV, legacyRootOf } from "../run-environment/legacy-temporary.ts";

const throwawayIn = (directory: string) => throwaway({ dir: directory, port: 41_001, uiPort: 41_002, hold: { kind: "sleep" }, boardHold: null, quiet: false });
const wrapper = createWrapper({ exec: () => ({ status: null, stdout: "", stderr: "no program" }), readFile: (path) => readFileSync(path, "utf8"), env: {} });

test("HEY-67: the throwaway host names its primary project, and the start-up gh wrapper check passes on it and says nothing", async () => {
  const directory = temporaryDirectory("loop-load-stand-ins-");
  await throwawayIn(directory);
  const host = parseHostConfig(readFileSync(join(directory, "host.json"), "utf8"), "throwaway host.json");
  const said: string[] = [];
  const reading = startupGhWrapper({ host, wrapper, err: (line) => { said.push(line); } });
  assert.equal(host.primary, "fixture");
  assert.equal(reading.divergence, null);
  assert.deepEqual(said, []);
  assert.equal(statSync(join(directory, "bin", "gh")).mode & 0o777, 0o755, "the installed wrapper is executable");
});

test("HEY-67: the throwaway instance never sweeps its clones, which would check out and install the checkout under test", async () => {
  const { env } = await throwawayIn(temporaryDirectory("loop-load-stand-ins-sweep-"));
  assert.equal(env.ATOMAUT_CLONE_INSTALL_MS, String(2 ** 31 - 1));
});

test("HEY-539: a board whose passes are asked for makes none on a timer, and loads the preload that makes one when asked", async () => {
  const directory = temporaryDirectory("loop-load-stand-ins-asked-");
  const { env } = await throwaway({ dir: directory, port: 41_001, uiPort: 41_002, hold: { kind: "sleep" }, boardHold: null, quiet: true, passes: "asked" });
  assert.equal(env.ATOMAUT_TICK_MS, "2000000017");
  assert.match(env.NODE_OPTIONS ?? "", /loop-load-pass\.ts/);
  assert.equal(env.LOOP_LOAD_PASS_START, join(directory, "pass.start"));
  assert.equal(env.LOOP_LOAD_PASS_SETTLED, join(directory, "pass.settled"));
});

test("HEY-539: a quiet board spaces the stall look and the review start as far apart as its sweeps, so none comes round on a slow host; another board keeps its own", async () => {
  const { env } = await throwaway({ dir: temporaryDirectory("loop-load-stand-ins-looks-"), port: 41_001, uiPort: 41_002, hold: { kind: "sleep" }, boardHold: null, quiet: true });
  assert.deepEqual([env.ATOMAUT_STALL_LOOK_MS, env.ATOMAUT_REVIEW_START_MS, env.ATOMAUT_TICK_MS], ["600000", "600000", "5000"]);
  const busy = await throwawayIn(temporaryDirectory("loop-load-stand-ins-busy-"));
  assert.deepEqual([busy.env.ATOMAUT_STALL_LOOK_MS, busy.env.ATOMAUT_TICK_MS], [process.env.ATOMAUT_STALL_LOOK_MS, "1000"]);
});

test("HEY-539: a board that has started has not yet passed", () => {
  const directory = temporaryDirectory("hey-539-settled-");
  const { hasSettled } = controlsOf(directory);
  writeFileSync(join(directory, "pass.settled"), "started");
  assert.deepEqual([hasSettled("started"), hasSettled("passed")], [true, false]);
});

test("the throwaway is laid again in the same folder, as a start on other ports does", async () => {
  const directory = temporaryDirectory("loop-load-stand-ins-again-");
  await throwawayIn(directory);
  await assert.doesNotReject(throwawayIn(directory));
});

test("HEY-518: the throwaway's temp base and legacy root are folders of its own, whatever the caller's environment says", async () => {
  const directory = temporaryDirectory("loop-load-stand-ins-places-");
  const environment = await environmentUnderCaller(directory, { [BASE_ENV]: "/nowhere/base", [LEGACY_TMP_ROOT_ENV]: "/nowhere/legacy" });
  assert.equal(privateBase(environment), join(directory, "private-tmp"));
  assert.equal(legacyRootOf(environment), join(directory, "legacy-tmp"));
  assert.ok(statSync(privateBase(environment)).isDirectory());
  assert.ok(statSync(legacyRootOf(environment)).isDirectory());
  assert.notEqual(memoryBaseIn(environment), accountMemoryBase());
  assert.ok(memoryBaseIn(environment).startsWith(`${accountMemoryBase()}-`), "the account's base with a suffix of its own");
  assert.notEqual(memoryBaseIn(environment), memoryBaseIn({ [BASE_ENV]: "/another/base" }), "the base follows the environment asked about, not the caller's");
});

/** The environment of a throwaway laid in `directory` by a caller whose environment also holds `variables`, which are taken back once it is laid. */
async function environmentUnderCaller(directory: string, variables: Readonly<Record<string, string>>): Promise<NodeJS.ProcessEnv> {
  const before = Object.keys(variables).map((name) => [name, process.env[name]] as const);
  try {
    return await environmentWith(directory, variables);
  } finally {
    for (const [name, value] of before) restore(name, value);
  }
}

async function environmentWith(directory: string, variables: Readonly<Record<string, string>>): Promise<NodeJS.ProcessEnv> {
  Object.assign(process.env, variables);
  const laid = await throwawayIn(directory);
  return laid.env;
}

function restore(name: string, value: string | undefined): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}

const removalOf = (base: string, accountBase = "/nowhere/account"): string[] => {
  const said: string[] = [];
  removeEmptyMemoryBase(base, { accountBase, say: (line) => { said.push(line); } });
  return said;
};

test("HEY-518: the stop removes an empty memory base and says nothing, and one that is not there is no error", () => {
  const base = join(temporaryDirectory("loop-load-memory-"), "base");
  mkdirSync(base);
  assert.deepEqual(removalOf(base), []);
  assert.equal(existsSync(base), false);
  assert.deepEqual(removalOf(base), []);
});

test("HEY-518: a memory base that holds something is left with what it holds, and said", () => {
  const base = temporaryDirectory("loop-load-memory-full-");
  writeFileSync(join(base, "kept"), "");
  const said = removalOf(base);
  assert.equal(existsSync(join(base, "kept")), true);
  assert.equal(said.length, 1);
  assert.ok(said[0].includes(base));
});

test("HEY-518: the account's own memory base is never removed, even when it is empty", () => {
  const base = temporaryDirectory("loop-load-memory-account-");
  assert.deepEqual(removalOf(base, base), []);
  assert.equal(existsSync(base), true);
});

test("HEY-653: the throwaway board runs no doctor, and writes no doctor row", async () => {
  const { env } = await throwawayIn(temporaryDirectory("loop-load-stand-ins-doctor-"));
  assert.equal(env.ATOMAUT_DOCTOR_ROWS, "off");
});
