// @ts-check

/**
 * agent-org's test config: a THIN CALL into `@hey-proxie/toolchain` (ADR 0043, Decision 3; a11ign/a11ign#3738, the move of #3549 item 3), the one rstest
 * config every a11ign repository shares. It carries the `node:test` resolve hook and shim, `forks` isolated, the build cache on in CI only, the
 * worker cap locally, the run record and the verdict line. What is agent-org's is only where the repository is, and which files are tests.
 *
 * THE HOOK IS THE PACKAGE'S, NOT A COPY HERE. `defineToolchainConfig` loads `register-node-test-alias.mjs` into every worker itself, so this
 * repository has no hook of its own to keep in step with the package's (a second copy is what ADR 0043 Decision 3 rejected).
 *
 * `include` IS THE TWO GLOBS `node --test` WAS GIVEN, `.ts` AND `.mjs`: a11ign's own include matches `*.test.ts` only, and agent-org holds
 * `*.test.mjs` files too. `root` is this file's repository root, not the working directory, because the `gate` job runs it from the project's
 * root with the tool laid out at `packages/agent-org`.
 *
 * THE WORKER CAP IS THE PACKAGE'S: half the cores per run, and rstest's default in CI. #3536 holds the host to two suites, so two runs
 * of eight workers are the 16 cores. The slot is taken HERE, before a worker is started (HEY-55), because every run of this suite loads this file,
 * however it was started: `pnpm test`, a bare `rstest run`, or `check:changed`, which is already in one.
 *
 * A TEST HAS 5 MINUTES (HEY-147). The package sets no limit, so a test that awaits what nothing settles held its run, and its slot, until somebody killed it: two did for three days. With a
 * limit the run ends red and names the test.
 */
import { fileURLToPath } from "node:url";
import { defineToolchainConfig } from "@hey-proxie/toolchain/rstest-config";
import { holdSuiteSlot } from "../../src/suite-slot-hold.ts";

// A11-84: A TEST RUN MAY NOT WRITE THE REAL HOME'S BIN DIRECTORY. `writeGhWrapper` (src/host-units.ts) refuses a `gh` target inside the account's `.local/bin` while
// this is set, and it is set here, in the process rstest starts its workers from, so every worker and every child a test spawns inherits it. A test takes its bin
// directory from a fixture, and `src/packaging/tests-never-write-the-real-bin-dir.test.ts` reads the test files to hold it to that.
process.env.AGENT_ORG_UNDER_TEST ??= "1";

const root = fileURLToPath(new URL("../../", import.meta.url));

await holdSuiteSlot({ label: `rstest (${root})` });

/** The most one test or hook may take, far above what any healthy one does. */
const TEST_LIMIT_MS = 300_000;

export default {
  ...defineToolchainConfig({
    root,
    include: ["src/**/*.test.ts", "src/**/*.test.mjs", "plugins/**/*.test.ts"],
  }),
  testTimeout: TEST_LIMIT_MS,
  hookTimeout: TEST_LIMIT_MS,
  // EVERY RUN HAS A PRIVATE `TMPDIR` (a11ign/a11ign#3854, from the #3846 incident): the globalSetup makes `~/.cache/a11ign/tmp/run-*`, each test file's worker
  // points `TMPDIR` at its own directory inside it, and the teardown names the files that left something and removes the run. Both paths are relative to `root`.
  /** NO RUN SEES THE MACHINE'S LIVE HOST (HEY-74, `src/test-host.ts`): the second globalSetup lays a fixture host and names it in `AGENT_ORG_HOST`, whatever the caller had. THE THIRD PUTS A REFUSING `gh` SHIM FIRST ON `PATH` (HEY-178, `src/test-run-gh.ts`; each worker's `test-host-setup.ts` loads `test-run-gh-setup.ts`). */
  globalSetup: ["src/private-tmp.ts", "src/test-host.ts", "src/test-run-gh.ts"],
  // EVERY TEST IS OFF THE NETWORK (`src/offline-fetch.ts`), after its TMPDIR is set. The first entry takes the live host out before anything else loads.
  setupFiles: ["src/test-host-setup.ts", "src/private-tmp-setup.ts", "src/offline-setup.ts"],
};
