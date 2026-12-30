/** HEY-505: what the tests of a command that starts with `pnpm` share: a made-up pnpm, the project that names it, and where this process finds it */
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { delimiter, join } from "node:path";

import { written } from "./break-check.e2e.test.support.ts";
import type { SandboxProbe } from "./index/command.types.ts";
import { assertLines, bareRepository, checked, faultsFile, restoreAfterEach } from "./own-forms.e2e.test.support.ts";

export const VERSION = "99.0.0";

/** After each test of the file that calls it, what `onPath` changed is as it was. */
export const restoreHomeAfterEach = (): void => restoreAfterEach("HOME", "PATH", "COREPACK_HOME", "XDG_CACHE_HOME", "PNPM_HOME", "XDG_DATA_HOME");

/** A made-up pnpm: its `exec node` runs what follows, but only when it was told to fetch nothing and not to check the install, as a newer pnpm would reinstall. */
export const PNPM = `const { spawnSync } = require("node:child_process");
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

/** A project that names the made-up pnpm, checked with a command that starts with `pnpm exec`, by the sandbox probe `dependency`: the fault is tried and caught. */
export async function assertTried(dependency: SandboxProbe): Promise<void> {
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

/** Make `home` this process's home, and `script` the `pnpm` of the folder `folder` in it, first on `PATH`. */
export function onPath(home: string, folder: string, script: string): void {
  for (const name of ["COREPACK_HOME", "XDG_CACHE_HOME", "PNPM_HOME", "XDG_DATA_HOME"]) Reflect.deleteProperty(process.env, name);
  written(home, { [`${folder}/pnpm`]: script });
  chmodSync(join(home, folder, "pnpm"), 0o755);
  process.env.HOME = home;
  process.env.PATH = `${join(home, folder)}${delimiter}${process.env.PATH}`;
}
