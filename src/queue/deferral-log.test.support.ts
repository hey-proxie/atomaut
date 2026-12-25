/** Test support: what `deferral-log.test.ts` and its end-to-end file both use. */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFERRAL_LOG_FILE } from "./deferral-log.ts";

export const T0 = 1_000_000_000_000;
export const KEY = "orchestrator/pr-review-blocked/pr-3406";

export function inTmp(body: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "deferral-log-"));
  try { body(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

export const logOf = (dir: string) => { try { return readFileSync(join(dir, DEFERRAL_LOG_FILE), "utf8"); } catch (cause) { if ((cause as any).code === "ENOENT") return ""; throw cause; } };
