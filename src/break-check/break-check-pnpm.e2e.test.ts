/** HEY-505: a command that starts with `pnpm` runs in the copies with no network, from the person's corepack cache */
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { written } from "./break-check.e2e.test.support.ts";
import { assertTried, onPath, PNPM, restoreHomeAfterEach, VERSION } from "./break-check-pnpm.e2e.test.support.ts";
import { canSandbox } from "./one-run/isolation.ts";

restoreHomeAfterEach();

/** Give this process a home whose corepack cache holds the made-up pnpm, with corepack's `pnpm` first on `PATH`, and no other word of where anything is, as for a person who set none. */
function movedHome(): void {
  const home = homeWithPnpm();
  onPath(home, ".cache/node/corepack/bin", '#!/bin/sh\nexec corepack pnpm "$@"\n');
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
