/** What `test-run-gh.test.ts` and `test-run-gh.e2e.test.ts` both use. */
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { layRunGh } from "./test-run-gh.ts";
import type { LaidGuard } from "./test-run-gh.types.ts";

export const SYSTEM_PATH = "/usr/bin:/bin";

/** A directory holding a `gh` that appends `<GH_CONFIG_DIR>|<GH_TOKEN or none>|<args>` to `calls` and exits 0: the "next `gh`" the shim passes on to. */
export function recordingGh(): { directory: string; calls: () => string[] } {
  const directory = temporaryDirectory("test-run-gh-next-");
  const log = join(directory, "calls");
  writeFileSync(join(directory, "gh"), `#!/bin/sh\necho "$GH_CONFIG_DIR|\${GH_TOKEN:-none}|$*" >> '${log}'\n`);
  chmodSync(join(directory, "gh"), 0o755);
  return { directory, calls: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []) };
}

/** Run `body` with the guard laid over a `PATH` whose next `gh` is in `next`, and `extra` in the environment; the guard is removed after it. */
export function withGuard(next: string, extra: NodeJS.ProcessEnv, body: (env: NodeJS.ProcessEnv, guard: LaidGuard) => void): void {
  const env: NodeJS.ProcessEnv = { PATH: `${next}${delimiter}${SYSTEM_PATH}`, TMPDIR: temporaryDirectory("test-run-gh-tmp-"), ...extra };
  const guard = layRunGh(env);
  try {
    body(env, guard);
  } finally {
    guard.remove();
  }
}
