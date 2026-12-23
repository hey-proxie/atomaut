// @ts-check

/**
 * The test config is a thin call into the toolchain's, which loads its resolve hook into every worker, so this file keeps no copy of that hook.
 * `include` lists both globs `node --test` was given, `.ts` and `.mjs`, because atomaut holds `.mjs` tests too.
 * The suite slot is taken here, before any worker starts, because every run loads this file however it was started.
 * A test run may not write the real home's bin directory: writeGhWrapper refuses a gh target inside the account's `.local/bin` while ATOMAUT_UNDER_TEST is set, and it is set here, in the process rstest starts its workers from, so every worker and child inherits it.
 */
import { fileURLToPath } from "node:url";
import { defineToolchainConfig } from "@hey-proxie/toolchain/rstest-config";
import { holdSuiteSlot } from "../../src/suite-slot-hold.ts";

process.env.ATOMAUT_UNDER_TEST ??= "1";

/** The repository's root, not the working directory: the gate job runs this file from the project's root, with the tool laid out at packages/agent-org. */
const root = fileURLToPath(new URL("../../", import.meta.url));

await holdSuiteSlot({ label: `rstest (${root})` });

/** The most one test or hook may take, far above what any healthy one does. A test that awaits what nothing settles would hold its run and its slot until somebody killed it; with this limit the run ends red and names the test. */
const TEST_LIMIT_MS = 300_000;

export default {
  ...defineToolchainConfig({
    root,
    include: ["src/**/*.test.ts", "src/**/*.test.mjs", "plugins/**/*.test.ts"],
  }),
  testTimeout: TEST_LIMIT_MS,
  hookTimeout: TEST_LIMIT_MS,
  /** Every run has a private TMPDIR: the first globalSetup entry makes it, each test file's worker points TMPDIR at its own directory inside it, and the teardown removes the run. NO RUN SEES THE MACHINE'S LIVE HOST (HEY-74, `src/test-host.ts`): the second globalSetup lays a fixture host and names it in `ATOMAUT_HOST`, whatever the caller had. THE THIRD PUTS A REFUSING `gh` SHIM FIRST ON `PATH` (HEY-178, `src/test-run-gh.ts`; each worker's `test-host-setup.ts` loads `test-run-gh-setup.ts`). */
  globalSetup: ["src/private-tmp.ts", "src/test-host.ts", "src/test-run-gh.ts"],
  /** Every test is off the network, through `src/offline-fetch.ts`, after its TMPDIR is set; the first entry takes the live host out before anything else loads. */
  setupFiles: ["src/test-host-setup.ts", "src/private-tmp-setup.ts", "src/offline-setup.ts"],
};
