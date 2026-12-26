// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the host, the board and the clock are stand-ins
/** HEY-446: `scripts/host-use.ts` prints what a host's leases and live runs hold beside what it uses */
import assert from "node:assert/strict";
import { test } from "node:test";
import { entry } from "../../../scripts/host-use-program.ts";
import type { HostUseSeams } from "../../../scripts/host-use.types.ts";
import { GB, hostSample, scopeSample } from "../host-pressure/samples.test.support.ts";
import type { BudgetAnswer } from "./index.types.ts";

const UNIT = "agent-org-run-HEY_1";

const HELD = { jobs: 8, memoryBytes: 16 * GB, runs: 5, runCores: 1 };
const ANSWER: BudgetAnswer = { jobs: 4, memoryBytes: GB, state: "calm", reason: "calm", held: HELD };

/** The exit code of `argv` and the first line it says. */
async function exitAndFirstLine(argv: string[]): Promise<readonly [number, string]> {
  const { said, seams: made } = seams(async () => ANSWER);
  const code = await entry(argv, made);
  return [code, said[0]!];
}

/** A host of `budget` answers that is stopped after `stopAfter` looks: 25% busy over 16 cores, whose one run used a tenth of a core of its own beside a command that used 4. */
function seams(budget: HostUseSeams["budget"], stopAfter: number = 100) {
  const said: string[] = [];
  const stop = new AbortController();
  let looks = 0;
  const made: HostUseSeams = {
    out: (line) => void said.push(line),
    sample: async () => {
      looks++;
      const scope = (name: string, cores: number) => scopeSample({ unit: UNIT, scope: name, bytes: GB, cpuUsec: looks * cores * 25_000_000 });
      return hostSample({ at: looks * 25_000, scopes: [scope(`${UNIT}-1.scope`, 0.1), scope(`${UNIT}-cmd-2.scope`, 4)] });
    },
    cpu: () => ({ busy: looks * 100, total: looks * 400, cores: 16 }),
    budget,
    pause: async () => {
      if (looks >= stopAfter) stop.abort();
    },
    stopped: stop.signal,
  };
  return { said, seams: made };
}

const row = (said: readonly string[], name: string): string | undefined => said.find((line) => line.startsWith(`| ${name} |`))?.slice(name.length + 4, -2).trim();

test("HEY-446: the table says how often something waited, what was busy, what the leases and runs held and what each rule leaves out of reach", async () => {
  const { said, seams: made } = seams(async () => ({ ...ANSWER, waiting: [{ name: "n", unit: null, since: 0, waitedMs: 1, reason: "r" }] }));
  assert.equal(await entry(["--minutes=1", "--every=25"], made), 0);
  assert.equal(said.filter((line) => line.startsWith("1970-")).length, 2);
  const names = ["something waited in", "busy cores", "leased cores", "runs live", "cores the runs hold", "a run's own scope, cores", "a run's own scope above half a core", "leased memory, GB"];
  assert.deepEqual(names.map((name) => row(said, name)), ["2 of 2 samples", "4.0", "8.0", "5.0", "1.0", "0.10", "0%", "16.0"]);
  assert.equal(row(said, "cores out of reach by the old rule (a core a run and the reserve)"), "7.0");
  assert.equal(row(said, "cores out of reach now (what the runs hold and the reserve)"), "3.0");
});

test("HEY-446: an older board is said so, and the figures the host shows are still printed", async () => {
  const older: BudgetAnswer = { jobs: 4, memoryBytes: GB, state: "calm", reason: "calm" };
  const { said, seams: made } = seams(async () => older);
  await entry(["--minutes=1", "--every=25"], made);
  assert.ok(said.includes("the board is older than this script and does not say what is held"));
  assert.deepEqual([row(said, "something waited in"), row(said, "busy cores"), row(said, "leased cores")], ["0 of 2 samples", "4.0", "unknown"]);
});

test("HEY-446: an early end still prints the table, and a board that does not answer leaves its figures unknown", async () => {
  const { said, seams: made } = seams(async () => { throw new Error("no socket"); }, 2);
  await entry(["--minutes=30"], made);
  assert.equal(row(said, "samples"), "1, 25 s apart");
  assert.equal(row(said, "something waited in"), "unknown");
});

test("HEY-446: wrong flags print the usage", async () => {
  const answered = await Promise.all([["--every=31"], ["--minutes=0"], ["--hours=1"]].map(exitAndFirstLine));
  assert.deepEqual(answered.map(([code, first]) => [code, first.startsWith("usage: ")]), [[2, true], [2, true], [2, true]]);
});
