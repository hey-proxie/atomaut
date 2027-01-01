/**
 * The tree's own rstest config, loaded by its path, with a JSON report of the run. It is kept outside the tree a builder can write.
 */
import process from "node:process";
import { pathToFileURL } from "node:url";

import type { LoadedSuite } from "./scoring.types.ts";

const { default: suite } = await import(pathToFileURL(process.env.EVAL_SUITE_CONFIG as string).href) as LoadedSuite;

export default { ...suite, reporters: [["json", { outputPath: process.env.EVAL_REPORT }]] };
