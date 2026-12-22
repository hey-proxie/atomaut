/** A project of its own for `run-limit.test.ts`, which runs it: no file here matches the UI config's `*.test.ts`. */
import { fileURLToPath } from "node:url";
import { runLimitReporters } from "../run-limit.ts";

export default {
  root: fileURLToPath(new URL("./", import.meta.url)),
  include: ["*.fixture.ts"],
  globals: true,
  testTimeout: 0,
  hookTimeout: 0,
  reporters: ["default", ...runLimitReporters(process.env)],
};
