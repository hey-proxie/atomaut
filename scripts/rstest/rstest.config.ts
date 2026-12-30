// @ts-check

/**
 * The test config is a thin call into the toolchain's, which loads its resolve hook into every worker, so this file keeps no copy of that hook.
 * `include` lists both globs `node --test` was given, `.ts` and `.mjs`, because atomaut holds `.mjs` tests too.
 * The suite slot is taken here, before any worker starts, because every run loads this file however it was started.
 * A test run may not write the real home's bin directory: writeGhWrapper refuses a gh target inside the account's `.local/bin` while ATOMAUT_UNDER_TEST is set, and it is set here, in the process rstest starts its workers from, so every worker and child inherits it.
 */
import { fileURLToPath } from "node:url";

import { defineToolchainConfig } from "@hey-proxie/toolchain/rstest-config";

import { present } from "../../src/lib/present.ts";
import { leaseSuiteRun } from "../../src/suite-slots/leased-start.ts";
import { holdSuiteSlot } from "../../src/suite-slots/suite-slot-hold-program.ts";
import { budgetWorkers } from "../check-changed/test-workers.ts";

process.env.ATOMAUT_UNDER_TEST ??= "1";

/** The repository's root, not the working directory: the gate job runs this file from the project's root, with the tool laid out at packages/agent-org. */
const root = fileURLToPath(new URL("../../", import.meta.url));

await leaseSuiteRun();
await holdSuiteSlot({ label: `rstest (${root})` });

/** The most one test or hook may take, far above what any healthy one does. A test that awaits what nothing settles would hold its run and its slot until somebody killed it; with this limit the run ends red and names the test. */
const TEST_LIMIT_MS = 300_000;

const toolchain = defineToolchainConfig({
  root,
  include: ["src/**/*.test.ts", "src/**/*.test.mjs", "plugins/**/*.test.ts"],
});
/** The toolchain states its pool as options, never as the pool's name alone, which its return type would also allow. */
const pool = toolchain.pool as Exclude<typeof toolchain.pool, string | undefined>;
const workers = budgetWorkers();

export default {
  ...toolchain,
  /** V8's collection of WebAssembly code can free one import wrapper twice when several threads use WebAssembly, and the worker dies of SIGTRAP (HEY-531, https://github.com/nodejs/node/issues/66366). A thread that loads a `.ts` file does, since Node strips the types with WebAssembly. Drop the flag once the pinned Node has the V8 fix 9b8ca54d5a. */
  pool: { ...pool, ...(workers !== null && { maxWorkers: workers }), execArgv: [...present(pool.execArgv, "the toolchain's arguments for each worker"), "--no-wasm-code-gc"] },
  testTimeout: TEST_LIMIT_MS,
  hookTimeout: TEST_LIMIT_MS,
  /** Every run has a private TMPDIR: the first globalSetup entry makes it, each test file's worker points TMPDIR at its own directory inside it, and the teardown removes the run. NO RUN SEES THE MACHINE'S LIVE HOST (HEY-74, `src/test-host/test-host.ts`): the second globalSetup lays a fixture host and names it in `ATOMAUT_HOST`, whatever the caller had. THE THIRD PUTS A REFUSING `gh` SHIM FIRST ON `PATH` (HEY-178, `src/test-host/test-run-gh.ts`; each worker's `test-host-setup.ts` loads `test-run-gh-setup.ts`). THE FOURTH, WHERE `ATOMAUT_SPAWN_LIMIT=1`, HOLDS EACH TEST FILE TO A NUMBER OF PROGRAMS STARTED, NONE FOR A UNIT TEST THAT IS NOT LISTED (`src/test-host/test-spawn-limit.ts`; its count is made by the first setup file). THE FIFTH READS GIT'S LISTS OF THE TREE ONCE, so no unit test starts `git` for them (`src/test-host/tree-listing.ts`; the last setup file hands them out). */
  globalSetup: ["src/test-host/private-temporary.ts", "src/test-host/test-host.ts", "src/test-host/test-run-gh.ts", "src/test-host/test-spawn-limit.ts", "src/test-host/tree-listing.ts"],
  /** Every test is off the network, through `src/test-host/stand-ins/offline-fetch.ts`, after its TMPDIR is set; the second entry takes the live host out before anything of a test loads. The first patches the spawns and must stay first: a bundled import of `child_process` before it would be a copy nothing counts. The second, right after it, is the stand a unit test answers a program start through (`src/test-host/stand-ins/program-front.ts`). */
  setupFiles: ["src/test-host/test-spawn-count-setup.ts", "src/test-host/program-front-setup.ts", "src/test-host/test-host-setup.ts", "src/test-host/private-temporary-setup.ts", "src/test-host/offline-setup.ts", "src/test-host/tree-listing-setup.ts"],
};
