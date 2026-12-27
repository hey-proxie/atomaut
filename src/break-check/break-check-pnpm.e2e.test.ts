/** HEY-505: a command that starts with `pnpm` runs in the copies with no network, from the person's corepack cache */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { written } from "./break-check.e2e.test.support.ts";
import type { SandboxProbe } from "./index.types.ts";
import { canSandbox } from "./isolation.ts";
import { assertLines, bareRepository, checked, faultsFile, restoreAfterEach } from "./own-forms.e2e.test.support.ts";

const VERSION = "99.0.0";
restoreAfterEach("HOME", "COREPACK_HOME", "XDG_CACHE_HOME");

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

/** Give this process a home whose corepack cache holds the made-up pnpm, and no other word of where the cache is, as for a person who set none. */
function movedHome(): void {
  delete process.env.COREPACK_HOME;
  delete process.env.XDG_CACHE_HOME;
  process.env.HOME = homeWithPnpm();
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
