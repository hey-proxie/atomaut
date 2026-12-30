/**
 * HEY-127: NOTHING SPELLS THE STATE DIRECTORY BUT `host-config.ts`. #2799 routed four readers through `stateEntryPath`, and others went on building
 * the path from `HOME` or `homedir()`, so a host that declared a `stateDir` had its state split in two, and a test run kept them off the live
 * directory only by the `HOME` swap. The ratchet fails the next one; the cases below it read the routed defaults the way
 * `host-state-directory-wiring.test.ts` reads #2799's four.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { recoveryStateDirectory } from "../../crash-recover-program.ts";
import { homeHostConfig, stateEntryPath } from "../../host/host-config.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { TEST_STATE_DIR_ENV } from "../../lib/test-runs/test-run-state.ts";
import { HOME_CHECKOUT, PROJECT_DECLARATION_PATH } from "../../project/project-config.ts";
import { REMOVAL_LOG_ENV, removalLogPath } from "../../worktree/worktree-removal.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SRC = join(ROOT, "src");

const SCANNED = ["src", "plugins"];
const SOURCE = /\.(?:ts|mjs|js|sh)$/;
const TEST_FILE = /\.test\.(?:ts|mjs|js)$/;
const COMMENT_LINE = /^\s*(?:\/\/|\/?\*|#)/;
const SPELLING = /\.cache\/(?:a11ign|atomaut)|["']\.cache["'],\s*["'](?:a11ign|atomaut)["']|\.local\/state\/atomaut|["']\.local["'],\s*["']state["'],\s*["']atomaut["']/;

/** The files that may spell it, each with why. An entry that no longer spells it fails below, so the list cannot outlive its reasons. */
const ALLOWED: Record<string, string> = {
  "src/host/default-state-directory.ts": "`defaultStateDirectory`, the one spelling of the default",
  "plugins/voice/enrolment/enrol-command.ts": "the voiceprint's default folder: a plugin imports core's types only, so it cannot import the leaf",
  "src/test-host/private-temporary.ts": "the base of the temporary files, not state: #3849's tmpfiles rule ages it out by this name",
  "src/test-host/test-host.ts": "`KEPT_UNDER_MACHINE_HOME`, which keeps that temporary base under the machine's home in a test run",
  "src/ticket-mode/config-schema/config-schema/machine.ts": "the text the settings page shows for `stateDir`",
  "src/install/migration/state-directory-migration.ts": "the state-dir migration, whose work is the move itself: it names the directory it moves out of and the one it moves into",
  "src/install/update/update-cut-short-in-process.test.support.ts": "the update test's stand-in for a unit, which looks for the queue at its new place",
  "src/monitoring/line-cases.test.support.ts": "a sample log line, read as text",
  "src/ticket-mode/config-schema/every-key-host-fixture.ts": "a host file that declares a `stateDir` of its own, in a made-up home",
  "src/install/update/update-cut-short-fixture.ts": "the host of 2026-12-19 the update tests lay, whose state is under the old name",
};

const spellingLines = (text: string) => text.split("\n").flatMap((line, index) => (!COMMENT_LINE.test(line) && SPELLING.test(line) ? `${index + 1}: ${line.trim()}` : []));

const sources = () => SCANNED.flatMap((top) => readdirSync(join(ROOT, top), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && SOURCE.test(entry.name) && !TEST_FILE.test(entry.name))
  .map((entry) => relative(ROOT, join(entry.parentPath, entry.name))));

test("HEY-127: POSITIVE CONTROL -- the scan finds the state directory, old and new, in code, and passes a comment", () => {
  assert.equal(spellingLines('const dir = `${home}/.cache/atomaut`;').length, 1);
  assert.equal(spellingLines('STORE="${HOME}/.cache/a11ign/trace/events.ndjson"').length, 1);
  assert.equal(spellingLines('const dir = join(homedir(), ".cache", "atomaut");').length, 1);
  assert.equal(spellingLines('const dir = `${home}/.local/state/atomaut`;').length, 1);
  assert.equal(spellingLines('const dir = join(home, ".local", "state", "atomaut");').length, 1);
  assert.deepEqual(spellingLines("// ~/.cache/atomaut\n * ~/.cache/a11ign\n/** ~/.cache/atomaut */\n# ~/.cache/atomaut"), []);
});

test("HEY-127: no source line under `src/` or `plugins/` spells the state directory -- ask `stateEntryPath`", () => {
  const files = sources();
  assert.ok(files.includes("plugins/github/host/manager-spend-post.sh") && files.includes("src/trace/trace.ts"), "POSITIVE CONTROL: the scan reaches both trees and both kinds of source");
  const offenders = files.filter((file) => !Object.hasOwn(ALLOWED, file))
    .flatMap((file) => spellingLines(readFileSync(join(ROOT, file), "utf8")).map((line) => `${file}:${line}`));
  assert.deepEqual(offenders, [], "these spell the state directory, so a host's `stateDir` does not move them: use `stateEntryPath` (`src/host/host-config.ts`)");
});

test("HEY-127: each allowed file still spells it, so no entry outlives its reason", () => {
  const unused = Object.keys(ALLOWED).filter((file) => spellingLines(readFileSync(join(ROOT, file), "utf8")).length === 0);
  assert.deepEqual(unused, []);
});

const FIXTURE_HOME = "/home/fixture";
const DEFAULT_STATE = `${FIXTURE_HOME}/.local/state/atomaut`;
const FIXTURE_STATE_DIR = "/srv/acme/state";
const STDERR_EXCERPT = 400;
const ENTRIES = { defaultRemovalLog: "worktree-removals", defaultStore: "trace/events.ndjson", defaultOut: "trace-pages" };
type Defaults = Record<keyof typeof ENTRIES, string>;

const moduleAt = (file: string) => JSON.stringify(join(SRC, file));
const READER = `
  const removal = await import(${moduleAt("worktree/worktree-removal.ts")});
  const receiver = await import(${moduleAt("trace/otel-receiver-program.ts")});
  const publish = await import(${moduleAt("trace/publish-program/arguments.ts")});
  process.stdout.write(JSON.stringify({ defaultRemovalLog: removal.defaultRemovalLog(),
    defaultStore: receiver.defaultStore(), defaultOut: publish.defaultOut() }));`;

/** A host file that is nothing like a11ign's, with `extra` fields such as a `stateDir`. Its checkout is a real one, because `project.json` is read from it on import. */
function hostFile(extra: Record<string, unknown> = {}): string {
  const path = join(temporaryDirectory("state-dir-spelled-"), "host.json");
  writeFileSync(path, JSON.stringify({
    schema: 1, home: "/srv/acme", binDir: "/srv/acme/bin", primary: "widgets", projects: [{ id: "widgets", checkout: HOME_CHECKOUT }],
    gh: { workers: "/srv/acme/workers", leads: "/srv/acme/leads", leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "w1", role: "lead" }] },
    ...extra,
  }));
  return path;
}

const defaultsUnder = (host: string) => JSON.parse(child(READER, { ATOMAUT_HOST: host, HOME: FIXTURE_HOME })) as Defaults;
const entriesUnder = (directory: string) => Object.fromEntries(Object.entries(ENTRIES).map(([name, entry]) => [name, `${directory}/${entry}`]));

/** Run `script` as a child in `cwd` with `environment` over this process's (a variable set to `undefined` is unset), and return what it printed. */
function child(script: string, environment: Record<string, string | undefined>, cwd?: string): string {
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd, env: { ...process.env, ...environment }, encoding: "utf8" });
  assert.equal(run.status, 0, `the child failed: ${run.stderr.slice(0, STDERR_EXCERPT)}`);
  return run.stdout;
}

test("HEY-127: with no `stateDir` each routed default is byte for byte the string it spelled", () => {
  assert.deepEqual(defaultsUnder(hostFile()), entriesUnder(DEFAULT_STATE));
});

test("HEY-127: with a `stateDir` each routed default is under it", () => {
  assert.deepEqual(defaultsUnder(hostFile({ stateDir: FIXTURE_STATE_DIR })), entriesUnder(FIXTURE_STATE_DIR));
});

/** A repository that declares a project and has no `host.json`, the layout of a tool that sits inside its project. */
function projectWithoutHostFile(): string {
  const project = temporaryDirectory("state-dir-spelled-project-");
  mkdirSync(join(project, ".agent-org"));
  copyFileSync(join(HOME_CHECKOUT, PROJECT_DECLARATION_PATH), join(project, PROJECT_DECLARATION_PATH));
  execFileSync("git", ["init", "--quiet"], { cwd: project, env: sandboxGitEnvironment() });
  return project;
}

test("HEY-127: a project with no `host.json` at all keeps the default paths, so a removal can still be logged", () => {
  const script = `
    const removal = await import(${moduleAt("worktree/worktree-removal.ts")});
    const receiver = await import(${moduleAt("trace/otel-receiver-program.ts")});
    const publish = await import(${moduleAt("trace/publish-program/arguments.ts")});
    process.stdout.write(JSON.stringify([removal.removalLogPath({}), receiver.defaultStore(), publish.defaultOut()]));`;
  const printed = child(script, { ATOMAUT_HOST: undefined, HOME: FIXTURE_HOME }, projectWithoutHostFile());
  assert.deepEqual(JSON.parse(printed), [ENTRIES.defaultRemovalLog, ENTRIES.defaultStore, ENTRIES.defaultOut].map((entry) => `${DEFAULT_STATE}/${entry}`));
});

test("HEY-127: the removal log's variable still wins over its default", () => {
  assert.equal(removalLogPath({ [REMOVAL_LOG_ENV]: "/tmp/elsewhere" }), "/tmp/elsewhere");
  assert.equal(removalLogPath({}), stateEntryPath("worktree-removals"));
});

test("HEY-127: the crash recovery's state directory follows the `stateDir` of the host it already read", async () => {
  assert.equal(await recoveryStateDirectory({ stateDir: FIXTURE_STATE_DIR }, FIXTURE_HOME), FIXTURE_STATE_DIR);
  assert.equal(await recoveryStateDirectory({}, FIXTURE_HOME), DEFAULT_STATE);
});

test("HEY-127: importing the crash recovery or the wake parsers reads no declaration", () => {
  const unreadable = join(temporaryDirectory("state-dir-spelled-cut-"), "host.json");
  writeFileSync(unreadable, "");
  const script = `await import(${moduleAt("crash-recover-program.ts")}); await import(${moduleAt("readings/wakes-per-row.ts")}); process.stdout.write("imported");`;
  assert.equal(child(script, { ATOMAUT_HOST: unreadable, HOME: FIXTURE_HOME }), "imported");
});

const DIRECTORY = `const { stateEntryPath } = await import(${moduleAt("host/host-config.ts")}); process.stdout.write(stateEntryPath(""));`;

test("HEY-127: with `HOME` unset, a host with no `stateDir` resolves under the run's state directory in a test run", () => {
  const { stateDir } = homeHostConfig();
  assert.ok(stateDir, "POSITIVE CONTROL: the laid host declares the run's own");
  assert.equal(child(DIRECTORY, { ATOMAUT_HOST: hostFile(), HOME: undefined }), stateDir);
});

test("HEY-127: with `HOME` unset outside a test run, the default is under the account's home, never `undefined/`", () => {
  const outside = { ATOMAUT_HOST: hostFile(), HOME: undefined, [TEST_STATE_DIR_ENV]: undefined };
  assert.equal(child(DIRECTORY, outside), `${userInfo().homedir}/.local/state/atomaut`);
});
