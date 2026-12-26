// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- each run is `bin.ts` on a host file under a temporary HOME; the program prints a path and reaches no network, `gh` or herdr
/** The real starts. HEY-267: `atomaut state:path <entry>` is how a process outside atomaut learns where a state entry is, so it answers from the host file the services use, from any directory. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseHostConfig } from "../host/host-config.ts";
import { inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { withoutStateDirectory } from "../lib/stand-ins/undeclared-host-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { main } from "./state-path-command.ts";

const BIN = fileURLToPath(new URL("../bin.ts", import.meta.url));
const RUN_LIMIT_MS = 60_000;

test("HEY-267: state:path prints the entry under the host's stateDir", async () => {
  const stateDirectory = join(temporaryDirectory("state-path-declared-"), "state");
  const run = await inProcess(() => main(["lab-jobs"], { host: parseHostConfig(projectHost(stateDirectory)), env: {} }));
  assert.deepEqual([run.status, run.stdout], [0, `${stateDirectory}/lab-jobs\n`], run.stderr);
  assert.equal(existsSync(stateDirectory), false, "it creates nothing");
});

test("HEY-267: state:path prints the default when the host declares no stateDir", async () => {
  const home = temporaryDirectory("state-path-home-");
  const run = await inProcess(() => main(["lab-jobs"], { host: parseHostConfig(projectHost()), home, env: {} }));
  assert.deepEqual([run.status, run.stdout], [0, `${home}/.cache/atomaut/lab-jobs\n`], run.stderr);
});

test("HEY-267: state:path answers from a directory that holds no project", () => {
  const where = site(projectHost("/srv/state"));
  assert.equal(existsSync(join(where.cwd, ".agent-org")), false);
  const run = statePath(where, ["state:path", "events/queue.jsonl"]);
  assert.deepEqual([run.status, run.stdout], [0, "/srv/state/events/queue.jsonl\n"], run.stderr);
});

test("HEY-267: state:path never answers the default for a host file it cannot read", () => {
  assert.throws(() => parseHostConfig("{"), /host\.json/);
  const run = statePath(site(projectHost("relative/state")), ["state:path", "lab-jobs"]);
  assert.notEqual(run.status, 0);
  assert.equal(run.stdout, "");
  assert.match(run.stderr, /host\.json/, "the refusal names the host file, so it is the command's own reading that failed");
});

test("HEY-384: state:path on a ticket-only host prints the entry under its declared stateDir", () => {
  const run = statePath(site(JSON.stringify({ tickets: {}, stateDir: "/srv/ticket-state" })), ["state:path", "worktree-removals"]);
  assert.deepEqual([run.status, run.stdout], [0, "/srv/ticket-state/worktree-removals\n"], run.stderr);
});

/**
 * The run's laid host, which has a project, with `stateDir` in place of its own, or with none.
 * @param stateDirectory the state directory to put in place of the host's own, or none to keep it
 */
function projectHost(stateDirectory?: string): string {
  const host = withoutStateDirectory(readFileSync(process.env.ATOMAUT_HOST ?? "", "utf8"));
  return JSON.stringify(stateDirectory === undefined ? host : { ...host, stateDir: stateDirectory });
}

/** The state command with `commandArguments`, from `cwd`, with `ATOMAUT_HOST` unset so the host file is the one under `home`. */
function statePath({ home, cwd }: ReturnType<typeof site>, commandArguments: string[]) {
  const environment: NodeJS.ProcessEnv = { ...process.env, HOME: home };
  delete environment.ATOMAUT_HOST;
  delete environment.ATOMAUT_HOME;
  const { status, stdout, stderr } = spawnSync(process.execPath, [BIN, ...commandArguments], { cwd, env: environment, encoding: "utf8", timeout: RUN_LIMIT_MS });
  return { status, stdout, stderr };
}

/** A `HOME` of the test's own, whose default host file holds `hostJson`, and a directory that holds no project. */
function site(hostJson: string) {
  const home = temporaryDirectory("state-path-home-");
  mkdirSync(join(home, ".atomaut"));
  writeFileSync(join(home, ".atomaut", "host.json"), hostJson);
  return { home, cwd: temporaryDirectory("state-path-cwd-") };
}
