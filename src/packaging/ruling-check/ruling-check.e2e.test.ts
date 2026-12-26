// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- importing `work-gate.ts` reaches `defaultRun`, and this file never lets it run: `rulingOrdersNow` reads the items a ruling names and posts through the fake code host's rows (A11-160, step 6), and is handed a `run` that refuses.
/**
 * `src/decisions/ruling-check.ts`, `src/decisions/ruling-record.ts` and their wiring in `work-gate.ts`, #2997: A RULING CARRIES ITS OWN CHECK THAT IT TOOK EFFECT, AND THE TICK
 * RE-READS IT UNTIL IT DOES.
 *
 * THE INCIDENT, REPLAYED (the chairman, 2026-10-02): `ceo` ruled the freeze over at 06:50Z, and at 10:40Z three rows still carried a `Not-before: 2026-10-03T18:2x`
 * line, six more named it in prose, and two pull requests were still `hold:ceo`. The fixture below is that state; it is the positive control every "passes" here
 * is worth anything against.
 *
 * MUTATION, run by hand and recorded on the row: `evaluateCheck` returning `pass` for a non-empty population turns the 06:50Z test red.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readRulings, main as recordMain, RULINGS_FILE } from "../../decisions/ruling-record.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { PR_CHECK } from "./ruling-check.test.support.ts";
import type { AsyncScratchWork } from "./ruling-check.types.ts";

afterEach(() => forgetActivation());

const RECORD_CLI = fileURLToPath(new URL("../../commands/decisions/ruling-record-cli.ts", import.meta.url));

async function scratch<T>(work: AsyncScratchWork<T>): Promise<T> {
  const directory = mkdtempSync(join(tmpdir(), "ruling-check-"));
  try {
    return await work(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("#2997 THE CLI: `--on 2988 --check ...` records; no check is refused with exit 1 and nothing written", () => scratch(async (home) => {
  const environment = { PATH: process.env.PATH ?? "", HOME: home, ATOMAUT_HOST: hostFileWithoutStateDirectory() };
  const state = join(home, ".cache", "atomaut");
  const refused = spawnSync(process.execPath, [RECORD_CLI, "--session=ceo", "--on", "2988"], { encoding: "utf8", env: environment });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /name the state/);
  assert.equal(existsSync(join(state, RULINGS_FILE)), false);
  const recorded = await inProcess(() => recordMain({ argv: ["--session=ceo", "--on", "2988", "--check", PR_CHECK, "--check=closed #2867", "--at=2026-10-02T06:50:00Z"], stateDir: state }));
  assert.equal(recorded.status, 0, recorded.stderr);
  assert.match(recorded.stdout, /^RECORDED r2988-/);
  const [only] = readRulings(state).rulings;
  assert.deepEqual([only.on, only.by, only.checks, only.grace], [2988, "ceo", [PR_CHECK, "closed #2867"], 20]);
  assert.equal(recordMain({ argv: ["--session=ceo", "--on=2988", "--check", PR_CHECK, "--check=closed #2867", "--at=2026-10-02T06:50:00Z"], stateDir: state }), 0);
  assert.equal(readFileSync(join(state, RULINGS_FILE), "utf8").split("\n").filter(Boolean).length, 1, "the same ruling twice is one line");
}));
