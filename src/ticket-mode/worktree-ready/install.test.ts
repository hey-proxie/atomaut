/**
 * What `installDependencies` asks of pnpm and says of the answer, over a pnpm that is stubbed; `install.e2e.test.ts` runs the real one.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { installDependencies } from "./install.ts";
import type { AskedCall, PnpmResult } from "./install.types.ts";

/** A folder with a lockfile, and a pnpm that answers `results` in turn and records what it was asked. */
function stubbed(results: PnpmResult[]) {
  const worktree = temporaryDirectory("worktree-ready-stub-");
  writeFileSync(join(worktree, "pnpm-lock.yaml"), "");
  const asked: AskedCall[] = [];
  const run = async (commandArguments: string[], _cwd: string, timeoutMs: number): Promise<PnpmResult> => {
    asked.push({ args: commandArguments.join(" "), timeoutMs });
    return results[asked.length - 1];
  };
  return { worktree, run, asked };
}

test("the line for a passed install says when a build script was not run", async () => {
  const held = stubbed([{ ok: true, output: "Ignored build scripts: onnxruntime-node@1.31.1" }]);
  assert.equal(await installDependencies(held.worktree, held), "dependencies installed (pnpm ran no build script of a package that is not approved)");
});

test("the store is tried first, the registry only when it fails, and both inside one budget", async () => {
  const held = stubbed([{ ok: true, output: "" }]);
  assert.equal(await installDependencies(held.worktree, held), "dependencies installed");
  assert.deepEqual(held.asked.map((call) => call.args), ["install --frozen-lockfile --config.strict-dep-builds=false --offline"]);
  const fetched = stubbed([{ ok: false, output: "ERR_PNPM_NO_OFFLINE_TARBALL  missing" }, { ok: true, output: "" }]);
  assert.equal(await installDependencies(fetched.worktree, fetched), "dependencies installed");
  assert.deepEqual(fetched.asked.map((call) => call.args), ["install --frozen-lockfile --config.strict-dep-builds=false --offline", "install --frozen-lockfile --config.strict-dep-builds=false"]);
  assert.ok(fetched.asked.every((call) => call.timeoutMs <= 90_000), JSON.stringify(fetched.asked));
});

test("a pnpm that cannot be started is a line, not a throw", async () => {
  const { worktree } = stubbed([]);
  const line = await installDependencies(worktree, { run: () => Promise.reject(new Error("could not find pnpm")) });
  assert.equal(line, "dependencies not installed: could not find pnpm. Run pnpm install --frozen-lockfile --config.strict-dep-builds=false there.");
});

test("a repository with no root pnpm-lock.yaml is left alone, and nothing is said", async () => {
  assert.equal(await installDependencies(temporaryDirectory("worktree-ready-none-"), { run: () => Promise.reject(new Error("must not run")) }), null);
});
