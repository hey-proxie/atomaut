// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `trace.ts compact-store` against a scratch store; nothing calls `gh`
/** `compact-store` started once as the host starts it. The other cases run it in process, in `trace-store-compact.test.ts`. */
import assert from "node:assert/strict";
import { cpSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { stateFileFor, emptyState } from "../trace/ingest-state.ts";
import { DIRTY, scratch, write } from "./trace-store-compact.test.support.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

const ENV_HOST = "ATOMAUT_HOST";

/**
 * `node src/trace/trace.ts compact-store ...`, as the host runs it.
 * @param dir the scratch directory the host file is read from
 * @param args the compact-store arguments, such as `--store` and `--dry-run`
 */
function cli(dir: string, ...args: string[]) {
  const run = spawnSync(process.execPath, ["src/trace/trace.ts", "compact-store", ...args], { cwd: ROOT, env: hostEnv(dir), encoding: "utf8" });
  return { status: run.status, out: run.stdout, err: run.stderr };
}

/**
 * What `trace.ts` refuses to import without: a declared project, which the caller's own wins over (`tmp-fixtures-are-removed.test.ts` does the same).
 * @param dir the scratch directory the fixture project and host file are written into
 */
function hostEnv(dir: string): NodeJS.ProcessEnv {
  if (process.env[ENV_HOST]) return process.env;
  const project = join(dir, "project");
  cpSync(join(ROOT, "src/packaging/fixtures/org-health/project"), project, { recursive: true });
  const hostFile = join(dir, "host.json");
  writeFileSync(hostFile, JSON.stringify({ schema: 1, home: dir, binDir: join(dir, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: project }],
    gh: { workers: join(dir, "workers"), leads: join(dir, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
  return { ...process.env, [ENV_HOST]: hostFile };
}

test("compact-store --dry-run changes nothing on disk and prints the lines, the distinct ids, the removed count and the count by kind", () => {
  const { dir, store } = scratch();
  write(store, DIRTY);
  writeFileSync(stateFileFor(store), JSON.stringify({ ...emptyState({ now: 0, since: 0 }), storeBytes: statSync(store).size }));
  const bytes = readFileSync(store);
  const state = readFileSync(stateFileFor(store));
  const run = cli(dir, "--store", store, "--dry-run");
  assert.equal(run.status, 0, run.err);
  assert.match(run.out, /before: 6 lines, 3 distinct ids, 3 lines to remove \(by kind: turn 2, wake 1\)/);
  assert.match(run.out, /dry run: 3 lines would be removed; nothing was written/);
  assert.ok(readFileSync(store).equals(bytes), "the store's bytes are equal before and after");
  assert.ok(readFileSync(stateFileFor(store)).equals(state), "so is the state");
  assert.deepEqual(readdirSync(dir).filter((name) => name.includes("bak") || name.endsWith(".tmp")), [], "no backup, no temp file");
});
