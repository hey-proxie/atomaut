/**
 * The suite's config of the checkout in `SLOW_CORE_ROOT`, with a JSON report of the run at `SLOW_CORE_REPORT` and, where `SLOW_CORE_LATE_END=1`, programs ended late (HEY-441).
 * A test or hook has one minute and not the suite's five, so that one which hangs only when slow fails while the check still has time, and is not passed over as unreached.
 * The checkout may be an older commit than this file, so its config is loaded by path.
 */
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { present } from "../../src/lib/present.ts";

const { default: suite } = await import(pathToFileURL(join(present(process.env.SLOW_CORE_ROOT, "the checkout that SLOW_CORE_ROOT names"), "scripts", "rstest", "rstest.config.ts")).href);
const lateEnd = process.env.SLOW_CORE_LATE_END === "1" ? [fileURLToPath(new URL("late-end-setup.ts", import.meta.url))] : [];

const TEST_LIMIT_MS = 60_000;

export default {
  ...suite,
  testTimeout: TEST_LIMIT_MS,
  hookTimeout: TEST_LIMIT_MS,
  setupFiles: [...suite.setupFiles, ...lateEnd],
  reporters: ["default", ["json", { outputPath: process.env.SLOW_CORE_REPORT }]],
};
