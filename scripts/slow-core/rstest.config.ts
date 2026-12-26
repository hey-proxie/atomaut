/**
 * The suite's config of the checkout in `SLOW_CORE_ROOT`, with a JSON report of the run at `SLOW_CORE_REPORT` and, where `SLOW_CORE_LATE_END=1`, programs ended late (HEY-441).
 * The checkout may be an older commit than this file, so its config is loaded by path.
 */
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const { default: suite } = await import(pathToFileURL(join(process.env.SLOW_CORE_ROOT!, "scripts", "rstest", "rstest.config.ts")).href);
const lateEnd = process.env.SLOW_CORE_LATE_END === "1" ? [fileURLToPath(new URL("./late-end-setup.ts", import.meta.url))] : [];

export default {
  ...suite,
  setupFiles: [...suite.setupFiles, ...lateEnd],
  reporters: ["default", ["json", { outputPath: process.env.SLOW_CORE_REPORT }]],
};
