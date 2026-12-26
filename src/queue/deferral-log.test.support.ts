/** Test support: what `deferral-log.test.ts` and its end-to-end file both use. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFERRAL_LOG_FILE } from "./deferral-log.ts";
import type { TemporaryDirectoryBody } from "./deferral-log.test.support.types.ts";

export const T0 = 1_000_000_000_000;
export const KEY = "orchestrator/pr-review-blocked/pr-3406";

export function inTemporary(body: TemporaryDirectoryBody) {
  const directory = mkdtempSync(join(tmpdir(), "deferral-log-"));
  try { body(directory); } finally { rmSync(directory, { recursive: true, force: true }); }
}

export const logOf = (directory: string) => { try { return readFileSync(join(directory, DEFERRAL_LOG_FILE), "utf8"); } catch (error) { if ((error as any).code === "ENOENT") return ""; throw error; } };
