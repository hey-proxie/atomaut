/**
 * Nothing here reaches the network or a real `gh`: each reading is a child `node` importing the tool's modules with `HOME` pointed at a path that is not the real one, against directories this file makes in a temp directory and deletes.
 * A variable that leaked into the live tick would otherwise move its drain marker and reviewer state without a word, so a set but unusable variable is refused, never a fallback.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SHADOW_COPY_MARKER, SHADOW_STATE_DIR_ENV, stateEntryPath } from "../../host/host-config.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import type { CopyRun, RefusalExpectation, ReadStatePaths, RootBody } from "./shadow-state-dir.e2e.types.ts";

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURE_HOME = "/home/fixture";
const STDERR_EXCERPT = 400;
/**
 * The fixture project's checkout must hold a `project.json`, because `project-config.ts` reads it from the host's primary.
 * This file reads the three state paths, not the vocabulary, so a11ign's own checkout stands in for the fixture's.
 */
const PRIMARY_CHECKOUT = HOME_CHECKOUT;

const READER = `
  const gate = await import(${JSON.stringify(`${SRC}work-gate/reads/read-memo-and-exit.ts`)});
  const vocabulary = await import(${JSON.stringify(`${SRC}work-gate/vocabulary.ts`)});
  const wake = await import(${JSON.stringify(`${SRC}wake/seat-reset.ts`)});
  process.stdout.write(JSON.stringify({ DRAIN_MARKER: gate.DRAIN_MARKER, REVIEWER_STATE_DIR: vocabulary.REVIEWER_STATE_DIR, ledger: wake.ledgerPathFrom([]) }));`;

/** One decision of the gate over an empty board, in the state directory the variable names. */
const DECIDER = `
  const gate = await import(${JSON.stringify(`${SRC}work-gate-program.ts`)});
  process.stdout.write(JSON.stringify(gate.decideAndReport({ readyRows: [], promotableRows: [], prs: [], openRows: [] })));`;
/** The file whose presence once made the gate record each decision under `shadow-reads/`. */
const FORMER_RECORDING_MARKER = "shadow-window-open";

function withRoot(body: RootBody) {
  const directory = mkdtempSync(join(tmpdir(), "a11y-shadow-state-dir-"));
  const root = realpathSync(directory);
  try { body(root); } finally { rmSync(root, { recursive: true, force: true }); }
}

/**
 * A directory the way the runner leaves one: made, with its marker written. The marker is the runner's own test for a directory it may empty, so a directory without it is refused.
 * @param root the directory the copy is made in
 */
function runnerCopy(root: string) {
  const copy = join(root, "copy");
  mkdirSync(copy);
  writeFileSync(join(copy, SHADOW_COPY_MARKER), "made by the runner\n");
  return copy;
}

test("with a runner-made copy named, all three readers resolve under it, ahead of what host.json declares", () => {
  withRoot((root) => {
    const copy = runnerCopy(root);
    const run = readFour(root, copy, "/srv/acme/state");
    assert.equal(run.status, 0, `the modules failed to import: ${run.stderr.slice(0, STDERR_EXCERPT)}`);
    assert.deepEqual(JSON.parse(run.stdout) as ReadStatePaths, {
      DRAIN_MARKER: `${copy}/drain`, REVIEWER_STATE_DIR: copy, ledger: `${copy}/wake-ledger`,
    });
    assert.equal(stateEntryPath("", { host: { stateDir: "/srv/acme/state" }, env: {} }), "/srv/acme/state",
      "POSITIVE CONTROL: the same host with the variable unset reads its own stateDir, so the copy above was chosen by the variable");
  });
});

function assertImportRefused(root: string, value: string, { what, message }: RefusalExpectation): void {
  const run = readFour(root, value);
  assert.notEqual(run.status, 0, `${what}: importing must fail`);
  assert.match(run.stderr, message, `${what}: the refusal names what was wrong`);
  assert.equal(run.stdout, "", `${what}: and no path was answered`);
}

/**
 * Import the three readers with `shadowDirectory` as the variable (or unset), and a host that declares `stateDir` only when `hostStateDirectory` is given.
 * The runner hands the candidate its copy through this variable, because `decide` has no state-directory parameter. A host is always written, since the tool finds its project through it and a standalone tool has no other way.
 * @param root the directory `host.json` is written in
 * @param shadowDirectory the value of the variable, or undefined to leave it unset
 * @param hostStateDirectory the `stateDir` the host declares, when the case declares one
 */
function readFour(root: string, shadowDirectory: string | undefined, hostStateDirectory?: string) {
  return runWithCopy(READER, { root, shadowDirectory, hostStateDirectory });
}

/**
 * Run `script` in a child node, on a fixture host whose state directory the variable names.
 * @param script the module the child runs
 * @param given the host's root directory, the value of the variable, and the `stateDir` the host declares
 * @param given.root the directory `host.json` is written in
 * @param given.shadowDirectory the value of the variable, or undefined to leave it unset
 * @param given.hostStateDirectory the `stateDir` the host declares, when the case declares one
 */
function runWithCopy(script: string, { root, shadowDirectory, hostStateDirectory }: CopyRun) {
  const environment: Record<string, string | undefined> = { ...process.env, HOME: FIXTURE_HOME, ATOMAUT_HOST: undefined, [SHADOW_STATE_DIR_ENV]: shadowDirectory };
  const file = join(root, "host.json");
  writeFileSync(file, JSON.stringify({
    schema: 1, home: "/srv/acme", binDir: "/srv/acme/bin", primary: "widgets", ...(hostStateDirectory === undefined ? {} : { stateDir: hostStateDirectory }),
    projects: [{ id: "widgets", checkout: PRIMARY_CHECKOUT }],
    gh: { workers: "/srv/acme/workers", leads: "/srv/acme/leads", leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "w1", role: "lead" }] },
  }));
  environment.ATOMAUT_HOST = file;
  return spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: environment as NodeJS.ProcessEnv, encoding: "utf8" });
}

test("set and unusable REFUSES naming the path, and prints no path: not a directory the runner made, relative, or empty", () => {
  withRoot((root) => {
    const notMade = join(root, "someone-elses-directory");
    mkdirSync(notMade);
    const cases: Array<[string, string, RegExp]> = [
      ["a directory without the runner's marker", notMade, new RegExp(`${RegExp.escape(notMade)} has no ${SHADOW_COPY_MARKER}`)],
      ["a path that does not exist", join(root, "nowhere"), /has no \.shadow-copy/],
      ["a relative path", "state/copy", /must be an absolute path/],
      ["the empty string", "", /must be an absolute path/],
    ];
    assert.equal(cases.length, 4, "POSITIVE CONTROL: four unusable spellings are tried, so an empty failure list is not a loop over nothing");
    const [[what, value, message]] = cases;
    assertImportRefused(root, value, { what, message });
    for (const [other, unusable, said] of cases) assert.throws(() => stateEntryPath("", { env: { [SHADOW_STATE_DIR_ENV]: unusable } }), said, other);
    const copy = runnerCopy(root);
    assert.equal(stateEntryPath("", { env: { [SHADOW_STATE_DIR_ENV]: copy } }), copy, "POSITIVE CONTROL: the refusal is about the value, since a runner-made copy is answered");
  });
});

test("the gate's decision writes nothing into its state directory, even where the file that once opened the shadow window is left", () => {
  withRoot((root) => {
    const copy = runnerCopy(root);
    writeFileSync(join(copy, FORMER_RECORDING_MARKER), "");
    const before = new Set(readdirSync(copy));
    const run = runWithCopy(DECIDER, { root, shadowDirectory: copy });
    assert.equal(run.status, 0, run.stderr.slice(0, STDERR_EXCERPT));
    assert.ok(Array.isArray(JSON.parse(run.stdout)), "POSITIVE CONTROL: the gate did decide, and answered its orders");
    assert.deepEqual(new Set(readdirSync(copy)), before);
  });
});
