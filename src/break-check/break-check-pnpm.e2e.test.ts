/** HEY-505: a command that starts with `pnpm` runs in the copies with no network, from the person's corepack cache, or from the pnpm home where corepack does not run `pnpm` */
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { written } from "./break-check.e2e.test.support.ts";
import type { SandboxProbe } from "./index.types.ts";
import { canSandbox } from "./isolation.ts";
import { assertLines, bareRepository, checked, faultsFile, restoreAfterEach } from "./own-forms.e2e.test.support.ts";

const VERSION = "99.0.0";
restoreAfterEach("HOME", "PATH", "COREPACK_HOME", "XDG_CACHE_HOME", "PNPM_HOME", "XDG_DATA_HOME");

/** A made-up pnpm: its `exec node` runs what follows, but only when it was told to fetch nothing and not to check the install, as a newer pnpm would reinstall. */
const PNPM = `const { spawnSync } = require("node:child_process");
if (process.env.COREPACK_ENABLE_NETWORK !== "0") {
  console.log("corepack may fetch");
  process.exit(1);
}
if (process.env.pnpm_config_verify_deps_before_run !== "false" || process.env.npm_config_verify_deps_before_run !== "false") {
  console.log("the install was checked");
  process.exit(1);
}
const rest = process.argv.slice(process.argv.indexOf("exec") + 2);
process.exit(spawnSync(process.execPath, rest, { stdio: "inherit" }).status);`;

/** A made-up \`pnpm\` that corepack does not run: as pnpm does, it switches to the version the project names, and would fetch one its home lacks. */
const STANDALONE = `#!/usr/bin/env node
const { existsSync } = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");
const home = process.env.PNPM_HOME ?? join(homedir(), ".local/share/pnpm");
const switched = join(home, ".tools/pnpm/${VERSION}/bin/pnpm.cjs");
if (!existsSync(switched)) {
  console.log("would fetch pnpm@${VERSION}");
  process.exit(1);
}
require(switched);
`;

/** A project that names the made-up pnpm, checked with a command that starts with `pnpm exec`, by the sandbox probe `dependency`: the fault is tried and caught. */
async function assertTried(dependency: SandboxProbe): Promise<void> {
  const root = bareRepository({
    "package.json": JSON.stringify({ name: "made-up", packageManager: `pnpm@${VERSION}` }),
    "value.mjs": "export const value = 1;\n",
    "check.mjs": "import { value } from './value.mjs';\nprocess.exit(value === 1 ? 0 : 1);\n",
    "faults.json": faultsFile([["two", "value.mjs", "1", "2"]]),
  });
  const { code, report } = await checked(root, ["--faults", "faults.json", "--", "pnpm", "exec", "node", "check.mjs"], { canSandbox: dependency });
  assert.equal(code, 0, report);
  assertLines(report, "1 faults, 1 tried, 1 caught, 0 not caught, 0 not reached.");
}

/** Give this process a home whose corepack cache holds the made-up pnpm, with corepack's `pnpm` first on `PATH`, and no other word of where anything is, as for a person who set none. */
function movedHome(): void {
  const home = homeWithPnpm();
  onPath(home, ".cache/node/corepack/bin", '#!/bin/sh\nexec corepack pnpm "$@"\n');
}

/** Give this process a home whose pnpm home holds the made-up pnpm, with a `pnpm` that switches to it first on `PATH`. */
function movedPnpmHome(): void {
  const home = temporaryDirectory("break-check-pnpm-home-");
  written(home, { [`.local/share/pnpm/.tools/pnpm/${VERSION}/bin/pnpm.cjs`]: PNPM });
  onPath(home, ".local/share/pnpm/bin", STANDALONE);
}

/** Make `home` this process's home, and `script` the `pnpm` of the folder `folder` in it, first on `PATH`. */
function onPath(home: string, folder: string, script: string): void {
  for (const name of ["COREPACK_HOME", "XDG_CACHE_HOME", "PNPM_HOME", "XDG_DATA_HOME"]) delete process.env[name];
  written(home, { [`${folder}/pnpm`]: script });
  chmodSync(join(home, folder, "pnpm"), 0o755);
  process.env.HOME = home;
  process.env.PATH = `${join(home, folder)}${delimiter}${process.env.PATH}`;
}

/** A home whose corepack cache holds the made-up pnpm, and nothing else. */
function homeWithPnpm(): string {
  const home = temporaryDirectory("break-check-corepack-home-");
  const cached = `.cache/node/corepack/v1/pnpm/${VERSION}`;
  const described = { locator: { name: "pnpm", reference: VERSION }, bin: { pnpm: "./bin/pnpm.cjs" }, hash: `sha512.${"0".repeat(128)}` };
  written(home, { [join(cached, ".corepack")]: JSON.stringify(described), [join(cached, "bin/pnpm.cjs")]: PNPM });
  return home;
}

const isSandboxed = await canSandbox();

test("HEY-505: in the sandbox, which has no network, pnpm from the cache runs and the faults are tried", { skip: !isSandboxed && "no bubblewrap sandbox can be made here" }, async () => {
  movedHome();
  await assertTried(canSandbox);
});

test("HEY-505: with no sandbox too, corepack fetches nothing, and pnpm from the cache runs and the faults are tried", async () => {
  movedHome();
  await assertTried(async () => false);
});

test("HEY-505: in the sandbox, a pnpm that corepack does not run finds the version it switches to in the pnpm home", { skip: !isSandboxed && "no bubblewrap sandbox can be made here" }, async () => {
  movedPnpmHome();
  await assertTried(canSandbox);
});

test("HEY-505: with no sandbox too, a pnpm that corepack does not run finds the version it switches to in the pnpm home", async () => {
  movedPnpmHome();
  await assertTried(async () => false);
});
