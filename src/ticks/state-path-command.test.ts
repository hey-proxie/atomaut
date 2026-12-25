// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- each run is `bin.ts` on a host file under a temporary HOME; the program prints a path and reaches no network, `gh` or herdr
/** HEY-267: `atomaut state:path <entry>` is how a process outside atomaut learns where a state entry is, so it answers from the host file the services use, from any directory. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { withoutStateDir as withoutStateDirectory } from "../lib/undeclared-host-fixture.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";

const BIN = fileURLToPath(new URL("../bin.ts", import.meta.url));
const RUN_LIMIT_MS = 60_000;
const USAGE_EXIT = 2;

test("HEY-267: state:path prints the entry under the host's stateDir", () => {
  const stateDirectory = join(tmpDir("state-path-declared-"), "state");
  const run = statePath(site(projectHost(stateDirectory)), "lab-jobs");
  assert.deepEqual([run.status, run.stdout], [0, `${stateDirectory}/lab-jobs\n`], run.stderr);
  assert.equal(existsSync(stateDirectory), false, "it creates nothing");
});

test("HEY-267: state:path prints the default when the host declares no stateDir", () => {
  const where = site(projectHost());
  const run = statePath(where, "lab-jobs");
  assert.deepEqual([run.status, run.stdout], [0, `${where.home}/.cache/atomaut/lab-jobs\n`], run.stderr);
});

test("HEY-267: state:path answers from a directory that holds no project", () => {
  const where = site(projectHost("/srv/state"));
  assert.equal(existsSync(join(where.cwd, ".agent-org")), false);
  const run = statePath(where, "events/queue.jsonl");
  assert.deepEqual([run.status, run.stdout], [0, "/srv/state/events/queue.jsonl\n"], run.stderr);
});

test("HEY-267: state:path refuses anything but one relative entry", () => {
  const where = site(projectHost("/srv/state"));
  for (const arguments_ of [[], ["lab-jobs", "events"], [""], ["/etc/passwd"], ["../lab-jobs"], ["lab-jobs/../.."], ["--help"], ["-x"], ["lab-jobs", "--json"]]) assertUsage(where, arguments_);
});

test("HEY-267: state:path never answers the default for a host file it cannot read", () => {
  for (const hostJson of ["{", projectHost("relative/state")]) assertNoPath(hostJson);
});

/**
 * The run's laid host, which has a project, with `stateDir` in place of its own, or with none.
 * @param stateDirectory the state directory to put in its place, or none to keep the host's own
 */
function projectHost(stateDirectory?: string): string {
  const host = withoutStateDirectory(readFileSync(process.env.ATOMAUT_HOST ?? "", "utf8"));
  return JSON.stringify(stateDirectory === undefined ? host : { ...host, stateDir: stateDirectory });
}

/**
 * `args` on `where` is refused with the usage and no path.
 * @param where the site the run is made from
 * @param arguments_ the arguments the run is given
 */
function assertUsage(where: ReturnType<typeof site>, arguments_: string[]) {
  const run = statePath(where, ...arguments_);
  assert.deepEqual([run.status, run.stdout], [USAGE_EXIT, ""], `${JSON.stringify(arguments_)}: ${run.stderr}`);
  assert.match(run.stderr, /usage: atomaut state:path <entry>/);
}

/** A `HOME` of the test's own, whose default host file holds `hostJson`, and a directory that holds no project. */
function site(hostJson: string) {
  const home = tmpDir("state-path-home-");
  mkdirSync(join(home, ".atomaut"));
  writeFileSync(join(home, ".atomaut", "host.json"), hostJson);
  return { home, cwd: tmpDir("state-path-cwd-") };
}

/**
 * `atomaut state:path` with `args`, from `cwd`, with `ATOMAUT_HOST` unset so the host file is the one under `home`.
 * @param where the home and the directory the run is made from
 * @param where.home the home the host file is read from
 * @param where.cwd the directory the run is made from
 * @param arguments_ the arguments the command is given
 */
function statePath({ home, cwd }: ReturnType<typeof site>, ...arguments_: string[]) {
  const environment: NodeJS.ProcessEnv = { ...process.env, HOME: home };
  delete environment.ATOMAUT_HOST;
  delete environment.ATOMAUT_HOME;
  const { status, stdout, stderr } = spawnSync(process.execPath, [BIN, "state:path", ...arguments_], { cwd, env: environment, encoding: "utf8", timeout: RUN_LIMIT_MS });
  return { status, stdout, stderr };
}

/** A host file holding `hostJson` fails the command and prints no path. */
function assertNoPath(hostJson: string) {
  const run = statePath(site(hostJson), "lab-jobs");
  assert.notEqual(run.status, 0, hostJson);
  assert.equal(run.stdout, "", hostJson);
  assert.match(run.stderr, /host\.json/, "the refusal names the host file, so it is the command's own reading that failed");
}
