/**
 * The temporary directory the work-tick-health tests write their files in, removed again when the test's body returns.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InTemporaryDirectory } from "./work-tick-health-fixture.types.ts";

export function inDirectory<T>(use: InTemporaryDirectory<T>): T {
  const directory = mkdtempSync(join(tmpdir(), "tick-health-"));
  try {
    return use(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
