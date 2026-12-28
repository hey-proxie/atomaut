#!/usr/bin/env node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { measureAndPrint } from "./loop-load-program.ts";

const directory = mkdtempSync(join(tmpdir(), "agent-org-loop-load-"));
try {
  await measureAndPrint(directory);
} catch (error) {
  process.stderr.write(`loop-load: ${Error.isError(error) ? error.message : String(error)}\n`);
  process.exitCode = 2;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
