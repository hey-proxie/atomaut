/** What `test-run-gh.test.ts` and `test-run-gh.e2e.test.ts` both use. */
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { layRunGh, type LaidGuard } from "./test-run-gh.ts";

export const SYSTEM_PATH = "/usr/bin:/bin";

/** A directory holding a `gh` that appends `<GH_CONFIG_DIR>|<GH_TOKEN or none>|<args>` to `calls` and exits 0: the "next `gh`" the shim passes on to. */
export function recordingGh(): { dir: string; calls: () => string[] } {
  const dir = tmpDir("test-run-gh-next-");
  const log = join(dir, "calls");
  writeFileSync(join(dir, "gh"), `#!/bin/sh\necho "$GH_CONFIG_DIR|\${GH_TOKEN:-none}|$*" >> '${log}'\n`);
  chmodSync(join(dir, "gh"), 0o755);
  return { dir, calls: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []) };
}

/** Run `body` with the guard laid over a `PATH` whose next `gh` is in `next`, and `extra` in the environment; the guard is removed after it. */
export function withGuard(next: string, extra: NodeJS.ProcessEnv, body: (env: NodeJS.ProcessEnv, guard: LaidGuard) => void): void {
  const env: NodeJS.ProcessEnv = { PATH: `${next}${delimiter}${SYSTEM_PATH}`, TMPDIR: tmpDir("test-run-gh-tmp-"), ...extra };
  const guard = layRunGh(env);
  try {
    body(env, guard);
  } finally {
    guard.remove();
  }
}
