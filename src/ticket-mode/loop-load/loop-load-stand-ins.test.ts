/**
 * HEY-67: the throwaway instance's host passes the start-up check of the `gh` wrapper, so that its output holds no refusal to mistake for the cause of a failed start.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { parseHostConfig } from "../../host/host-config.ts";
import { startupGhWrapper } from "../../host-units/gh-wrapper-and-notes.ts";
import { createWrapper } from "../../../plugins/github/wrapper.ts";
import { memoryBaseIn, removeEmptyMemoryBase, throwaway } from "../../../scripts/loop-load-stand-ins.ts";
import { BASE_ENV, privateBase } from "../../test-host/private-temporary.ts";
import { LEGACY_TMP_ROOT_ENV, legacyRootOf } from "../run-environment/legacy-temporary.ts";
import { accountMemoryBase } from "../memory-folder/place.ts";

const throwawayIn = (directory: string) => throwaway({ dir: directory, port: 41001, uiPort: 41002, hold: { kind: "sleep" }, boardHold: null, quiet: false });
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
  if (value === undefined) delete process.env[name];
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
