/**
 * The drain marker, the reviewer state, the shadow gate's live directory and the wake ledger read the host's `stateDir`, and a host that declares none resolves each to the default directory as before.
 * Nothing here reaches the network or a real `gh`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homeHostConfig } from "../../host/host-config.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import type { Three, LazyThree } from "./host-state-dir-wiring.e2e.types.ts";
import { SRC, FIXTURE_HOME, FIXTURE_STATE_DIR, FIXTURE_CHECKOUT, fixtureHost } from "./host-state-directory-wiring.test.support.ts";

/** Spelled here and not in the support file: the guard against spelling the state directory (HEY-127) reads a support file as product source. */
const DEFAULT_STATE = `${FIXTURE_HOME}/.cache/atomaut`;

const REAL_CHECKOUT = HOME_CHECKOUT;
const STDERR_EXCERPT = 400;
/** The directory (the reviewer state), the drain marker and the ledger. */
const DISTINCT_PATHS = 3;

/** The three readings, in the order the row names them. */
const THREE = ["DRAIN_MARKER", "REVIEWER_STATE_DIR", "ledgerPathFrom([])"] as const;

const READER = `
  const gate = await import(${JSON.stringify(`${SRC}work-gate/reads/read-memo-and-exit.ts`)});
  const vocabulary = await import(${JSON.stringify(`${SRC}work-gate/vocabulary.ts`)});
  const wake = await import(${JSON.stringify(`${SRC}wake/seat-reset.ts`)});
  process.stdout.write(JSON.stringify({ DRAIN_MARKER: gate.DRAIN_MARKER, REVIEWER_STATE_DIR: vocabulary.REVIEWER_STATE_DIR,
    "ledgerPathFrom([])": wake.ledgerPathFrom([]) }));`;

const undeclaredReading: LazyThree = {};

/** The three under the fixture host that declares no `stateDir`, read by one start and then kept. */
function underDefaultHost(): Three {
  undeclaredReading.value ??= threeUnder(fixtureHost());
  return undeclaredReading.value;
}

function threeUnder(hostJson: string): Three {
  const run = readThreeUnder(hostJson);
  assert.equal(run.status, 0, `the modules failed to import: ${run.stderr.slice(0, STDERR_EXCERPT)}`);
  return JSON.parse(run.stdout) as Three;
}

/**
 * Import the tool's modules against `hostJson` in a child `node`, with `HOME` pointed at a path that is not the real one.
 * The three are read by importing them, since two are constants computed at import and a re-derivation would read its own copy.
 *
 * @param hostJson the host.json text to import against
 */
function readThreeUnder(hostJson: string) {
  const directory = mkdtempSync(join(tmpdir(), "state-dir-wiring-"));
  try {
    const environment = { ...process.env, HOME: FIXTURE_HOME, ATOMAUT_HOST: writeHostFile(directory, hostJson) };
    return spawnSync(process.execPath, ["--input-type=module", "-e", READER], { env: environment, encoding: "utf8" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function writeHostFile(directory: string, hostJson: string): string {
  const file = join(directory, "host.json");
  writeFileSync(file, hostJson.replace(FIXTURE_CHECKOUT, () => REAL_CHECKOUT));
  return file;
}

/** The three as this process resolves them, which found its project through the run's laid host. */
async function threeHere(): Promise<Three> {
  const gate = await import("../../work-gate/reads/read-memo-and-exit.ts");
  const vocabulary = await import("../../work-gate/vocabulary.ts");
  const wake = await import("../../wake/seat-reset.ts");
  return { DRAIN_MARKER: gate.DRAIN_MARKER, REVIEWER_STATE_DIR: vocabulary.REVIEWER_STATE_DIR, "ledgerPathFrom([])": wake.ledgerPathFrom([]) };
}

test("#2799: with no `stateDir` each of the three resolves to exactly today's string", () => {
  const today: Three = {
    DRAIN_MARKER: `${DEFAULT_STATE}/drain`,
    REVIEWER_STATE_DIR: DEFAULT_STATE,
    "ledgerPathFrom([])": `${DEFAULT_STATE}/wake-ledger`,
  };
  assert.deepEqual(underDefaultHost(), today, "a fixture host with no stateDir");
});

test("HEY-96: under the runner each of the three resolves under the laid host's `stateDir`, not under `HOME`", async () => {
  const { stateDir } = homeHostConfig();
  assert.ok(stateDir, "POSITIVE CONTROL: the laid host declares one");
  assert.deepEqual(await threeHere(), {
    DRAIN_MARKER: `${stateDir}/drain`,
    REVIEWER_STATE_DIR: stateDir,
    "ledgerPathFrom([])": `${stateDir}/wake-ledger`,
  });
});

test("#2799: with a fixture `stateDir` each of the three resolves under it, and the default directory is not among them", () => {
  assert.notEqual(FIXTURE_STATE_DIR, DEFAULT_STATE, "POSITIVE CONTROL: the fixture's stateDir is not a11ign's, checked before it is used");
  assert.ok(!FIXTURE_STATE_DIR.startsWith(DEFAULT_STATE) && !DEFAULT_STATE.startsWith(FIXTURE_STATE_DIR));
  const declared = threeUnder(fixtureHost({ stateDir: FIXTURE_STATE_DIR }));
  const undeclared = underDefaultHost();
  assert.deepEqual(declared, {
    DRAIN_MARKER: `${FIXTURE_STATE_DIR}/drain`,
    REVIEWER_STATE_DIR: FIXTURE_STATE_DIR,
    "ledgerPathFrom([])": `${FIXTURE_STATE_DIR}/wake-ledger`,
  });
  for (const name of THREE) {
    assert.notEqual(declared[name], undeclared[name], `POSITIVE CONTROL: ${name} differs between the two hosts, so "equal" above is not one text compared with itself`);
    assert.ok(!declared[name].includes(".cache/atomaut"), `${name} still names the default directory under a host that declares its own`);
  }
  assert.equal(new Set(THREE.map((name) => declared[name])).size, DISTINCT_PATHS, "POSITIVE CONTROL: the three are three distinct paths (the directory twice), not one string repeated");
});

test("#2799: an unreadable host declaration REFUSES the import, and is never answered with the default directory", () => {
  const run = readThreeUnder("{ not json");
  assert.notEqual(run.status, 0, "importing against a malformed host.json must fail");
  assert.match(run.stderr, /HostConfigRefusal|not valid JSON/);
  assert.equal(run.stdout, "", "and nothing was printed, so no path was answered");
});
