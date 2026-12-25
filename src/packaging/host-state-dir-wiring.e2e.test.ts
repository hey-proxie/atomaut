// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh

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
import { fileURLToPath } from "node:url";
import { homeHostConfig } from "../host/host-config.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";

const SRC = fileURLToPath(new URL("../", import.meta.url));
const FIXTURE_HOME = "/home/fixture";
const DEFAULT_STATE = `${FIXTURE_HOME}/.cache/atomaut`;
const FIXTURE_STATE_DIR = "/srv/acme/state";
/** The fixture project's checkout. It does not exist, and `project-config.ts` now reads `project.json` from the primary's checkout
 * (#2873), so `readFourUnder` swaps in a checkout that does: this file reads the four paths, not the vocabulary. */
const FIXTURE_CHECKOUT = "/srv/acme/repos/widgets";
const REAL_CHECKOUT = HOME_CHECKOUT;
const STDERR_EXCERPT = 400;
/** The directory (twice: the reviewer state and the shadow gate's live directory), the drain marker and the ledger. */
const DISTINCT_PATHS = 3;

/** The four readings, in the order the row names them. */
const FOUR = ["DRAIN_MARKER", "REVIEWER_STATE_DIR", "LIVE_STATE_DIR", "ledgerPathFrom([])"] as const;
type Four = Record<(typeof FOUR)[number], string>;

/**
 * A host that is nothing like a11ign's, with or without a `stateDir`.
 *
 * @param extra the fields added to the fixture host, over its defaults
 */
const fixtureHost = (extra: Record<string, unknown> = {}) => JSON.stringify({
  schema: 1, home: "/srv/acme", binDir: "/srv/acme/bin", primary: "widgets",
  projects: [{ id: "widgets", checkout: FIXTURE_CHECKOUT }],
  gh: { workers: "/srv/acme/workers", leads: "/srv/acme/leads", leadsHeader: ["acme leads"], leadsWorkspaces: [{ id: "w1", role: "lead" }] },
  ...extra,
});

const READER = `
  const gate = await import(${JSON.stringify(`${SRC}work-gate/reads/read-memo-and-exit.ts`)});
  const vocabulary = await import(${JSON.stringify(`${SRC}work-gate/vocabulary.ts`)});
  const shadow = await import(${JSON.stringify(`${SRC}readings/shadow-gate.ts`)});
  const wake = await import(${JSON.stringify(`${SRC}wake/seat-reset.ts`)});
  process.stdout.write(JSON.stringify({ DRAIN_MARKER: gate.DRAIN_MARKER, REVIEWER_STATE_DIR: vocabulary.REVIEWER_STATE_DIR,
    LIVE_STATE_DIR: shadow.LIVE_STATE_DIR, "ledgerPathFrom([])": wake.ledgerPathFrom([]) }));`;

let undeclaredReading: Four | undefined;

/** The four under the fixture host that declares no `stateDir`, read by one start and then kept. */
function underDefaultHost(): Four {
  undeclaredReading ??= fourUnder(fixtureHost());
  return undeclaredReading;
}

function fourUnder(hostJson: string): Four {
  const run = readFourUnder(hostJson);
  assert.equal(run.status, 0, `the modules failed to import: ${run.stderr.slice(0, STDERR_EXCERPT)}`);
  return JSON.parse(run.stdout) as Four;
}

/**
 * Import the tool's modules against `hostJson` in a child `node`, with `HOME` pointed at a path that is not the real one.
 * The four are read by importing them, since three are constants computed at import and a re-derivation would read its own copy.
 *
 * @param hostJson the host.json text to import against
 */
function readFourUnder(hostJson: string) {
  const dir = mkdtempSync(join(tmpdir(), "state-dir-wiring-"));
  try {
    const env = { ...process.env, HOME: FIXTURE_HOME, ATOMAUT_HOST: writeHostFile(dir, hostJson) };
    return spawnSync(process.execPath, ["--input-type=module", "-e", READER], { env, encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeHostFile(dir: string, hostJson: string): string {
  const file = join(dir, "host.json");
  writeFileSync(file, hostJson.replace(FIXTURE_CHECKOUT, REAL_CHECKOUT));
  return file;
}

/** The four as this process resolves them, which found its project through the run's laid host. */
async function fourHere(): Promise<Four> {
  const gate = await import("../work-gate/reads/read-memo-and-exit.ts");
  const vocabulary = await import("../work-gate/vocabulary.ts");
  const shadow = await import("../readings/shadow-gate.ts");
  const wake = await import("../wake/seat-reset.ts");
  return { DRAIN_MARKER: gate.DRAIN_MARKER, REVIEWER_STATE_DIR: vocabulary.REVIEWER_STATE_DIR, LIVE_STATE_DIR: shadow.LIVE_STATE_DIR, "ledgerPathFrom([])": wake.ledgerPathFrom([]) };
}

test("#2799: with no `stateDir` each of the four resolves to exactly today's string", () => {
  const today: Four = {
    DRAIN_MARKER: `${DEFAULT_STATE}/drain`,
    REVIEWER_STATE_DIR: DEFAULT_STATE,
    LIVE_STATE_DIR: DEFAULT_STATE,
    "ledgerPathFrom([])": `${DEFAULT_STATE}/wake-ledger`,
  };
  assert.deepEqual(underDefaultHost(), today, "a fixture host with no stateDir");
});

test("HEY-96: under the runner each of the four resolves under the laid host's `stateDir`, not under `HOME`", async () => {
  const { stateDir } = homeHostConfig();
  assert.ok(stateDir, "POSITIVE CONTROL: the laid host declares one");
  assert.deepEqual(await fourHere(), {
    DRAIN_MARKER: `${stateDir}/drain`,
    REVIEWER_STATE_DIR: stateDir,
    LIVE_STATE_DIR: stateDir,
    "ledgerPathFrom([])": `${stateDir}/wake-ledger`,
  });
});

test("#2799: with a fixture `stateDir` each of the four resolves under it, and the default directory is not among them", () => {
  assert.notEqual(FIXTURE_STATE_DIR, DEFAULT_STATE, "POSITIVE CONTROL: the fixture's stateDir is not a11ign's, checked before it is used");
  assert.ok(!FIXTURE_STATE_DIR.startsWith(DEFAULT_STATE) && !DEFAULT_STATE.startsWith(FIXTURE_STATE_DIR));
  const declared = fourUnder(fixtureHost({ stateDir: FIXTURE_STATE_DIR }));
  const undeclared = underDefaultHost();
  assert.deepEqual(declared, {
    DRAIN_MARKER: `${FIXTURE_STATE_DIR}/drain`,
    REVIEWER_STATE_DIR: FIXTURE_STATE_DIR,
    LIVE_STATE_DIR: FIXTURE_STATE_DIR,
    "ledgerPathFrom([])": `${FIXTURE_STATE_DIR}/wake-ledger`,
  });
  for (const name of FOUR) {
    assert.notEqual(declared[name], undeclared[name], `POSITIVE CONTROL: ${name} differs between the two hosts, so "equal" above is not one text compared with itself`);
    assert.ok(!declared[name].includes(".cache/atomaut"), `${name} still names the default directory under a host that declares its own`);
  }
  assert.equal(new Set(FOUR.map((name) => declared[name])).size, DISTINCT_PATHS, "POSITIVE CONTROL: the four are three distinct paths (the directory twice), not one string repeated");
});

test("#2799: an unreadable host declaration REFUSES the import, and is never answered with the default directory", () => {
  const run = readFourUnder("{ not json");
  assert.notEqual(run.status, 0, "importing against a malformed host.json must fail");
  assert.match(run.stderr, /HostConfigRefusal|not valid JSON/);
  assert.equal(run.stdout, "", "and nothing was printed, so no path was answered");
});
