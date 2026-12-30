/** HEY-505: where corepack does not run `pnpm`, the version it switches to is found in the pnpm home */
import { test } from "node:test";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { written } from "./break-check.e2e.test.support.ts";
import { assertTried, onPath, PNPM, restoreHomeAfterEach, VERSION } from "./break-check-pnpm.e2e.test.support.ts";
import { canSandbox } from "./one-run/isolation.ts";

restoreHomeAfterEach();

/** A made-up `pnpm` that corepack does not run: as pnpm does, it switches to the version the project names, and would fetch one its home lacks. */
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

/** Give this process a home whose pnpm home holds the made-up pnpm, with a `pnpm` that switches to it first on `PATH`. */
function movedPnpmHome(): void {
  const home = temporaryDirectory("break-check-pnpm-home-");
  written(home, { [`.local/share/pnpm/.tools/pnpm/${VERSION}/bin/pnpm.cjs`]: PNPM });
  onPath(home, ".local/share/pnpm/bin", STANDALONE);
}

const isSandboxed = await canSandbox();

test("HEY-505: in the sandbox, a pnpm that corepack does not run finds the version it switches to in the pnpm home", { skip: !isSandboxed && "no bubblewrap sandbox can be made here" }, async () => {
  movedPnpmHome();
  await assertTried(canSandbox);
});

test("HEY-505: with no sandbox too, a pnpm that corepack does not run finds the version it switches to in the pnpm home", async () => {
  movedPnpmHome();
  await assertTried(async () => false);
});
