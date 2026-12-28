/** Test support: what `prune-temporary.test.ts` and its end-to-end file share. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { HOUR_MS } from "../fixtures/prune-temporary-fixture.ts";

/** The session that runs the sweep. No process names its uuid and nothing holds it open, so the own-scratchpad refusal is the only guard against a sweep deleting its own working directory. */
export const LIVE_SESSION = "5913388d-3a80-4a63-9453-b4c7583486f6";
/** Authorities with nothing live in them -- each test names the one it is actually about. */
export const NOTHING_LIVE = {
  openPrs: new Set<number>(), held: new Set<string>(), selfSessions: new Set<string>(),
  now: Date.now(), mtime: () => Date.now() - 100 * HOUR_MS,
};
export function leftover(root: string, name: string): string {
  const path = join(root, name);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "output.log"), "review output\n");
  return path;
}
