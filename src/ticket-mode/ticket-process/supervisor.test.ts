// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the clock, the command, the ports and the health answers are made up; nothing is started
/** HEY-261: a ticket process is tried 4 times at most, ended at its limit, and forgiven after 10 healthy minutes */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { HOUR, MINUTE, specWith, START } from "./process.test.support.ts";
import type { ProcessSpec } from "./record.ts";
import { type Exit, supervise, type SupervisorSeams } from "./supervisor.ts";

/** One start of the command: how long it lives, for ever when not said, and how it then ends. */
type Life = Readonly<{ ms?: number; exit?: Exit }>;

const CRASH: Exit = { isClean: false, detail: "exit 1" };
const HEALTH = "http://127.0.0.1:8080/health";

/** Supervise `spec` over a clock of its own, with a command that lives `lives` in turn, the last again and again, and the seams `over` changes; what was started, ended and told, each with its time from the start. */
async function supervised(spec: ProcessSpec, lives: readonly Life[], over: Partial<SupervisorSeams> = {}) {
  let now = START;
  const starts: number[] = [];
  const ends: number[] = [];
  const told: string[] = [];
  const seams: SupervisorSeams = {
    now: () => now,
    wait: async (ms) => { now += ms; },
    start: () => {
      const { ms = Infinity, exit = CRASH } = lives[Math.min(starts.length, lives.length - 1)]!;
      const over = now + ms;
      starts.push(now - START);
      return {
        exitWithin: async (within) => {
          const isOver = over <= now + within;
          now = Math.min(over, now + within);
          return isOver ? exit : null;
        },
        end: async () => void ends.push(now - START),
      };
    },
    portProblem: async () => null,
    isHealthy: async () => true,
    tell: ({ status, failures, detail }) => void told.push([status, failures, detail].join(" ").trim()),
    ...over,
  };
  await supervise(spec, seams);
  return { starts, ends, told, tookMs: now - START };
}

test("HEY-261: a command that fails at once is started 4 times, 1, 5 and 15 seconds apart, and no fifth time", async () => {
  const { starts, told } = await supervised(specWith(), [{ ms: 0 }]);
  assert.deepEqual(starts, [0, 1_000, 6_000, 21_000]);
  assert.deepEqual(told, ["running 0", "retrying 1 exit 1", "running 1", "retrying 2 exit 1", "running 2", "retrying 3 exit 1", "running 3", "failed 4 exit 1"]);
});

test("HEY-261: a port in use is a failed try that starts nothing, and after 4 the process has failed for that reason", async () => {
  const asked: number[] = [];
  const { starts, told } = await supervised(specWith({ ports: [8080] }), [{}], { portProblem: async (port) => { asked.push(port); return `port ${port} is in use`; } });
  assert.deepEqual([starts, asked], [[], [8080, 8080, 8080, 8080]]);
  assert.equal(told.at(-1), "failed 4 port 8080 is in use");
});

test("HEY-261: three failed health checks in a row end the command, first looked at after a minute, and count as one failure", async () => {
  const { starts, ends, told } = await supervised(specWith({ health: HEALTH }), [{}], { isHealthy: async () => false });
  assert.equal(starts.length, 4);
  assert.equal(ends[0], 2 * MINUTE, "checks at 60, 90 and 120 seconds");
  assert.equal(told.at(-1), "failed 4 3 health checks failed in a row");
});

test("HEY-261: a health check that passes between failed ones starts their count again", async () => {
  const answers = [false, false, true, false, false, true, false, false];
  const { starts, told } = await supervised(specWith({ health: HEALTH, deadline: START + 8 * MINUTE }), [{}], { isHealthy: async () => answers.shift() ?? true });
  assert.deepEqual([starts.length, told.at(-1)], [1, "limit 0"]);
});

test("HEY-261: 10 healthy minutes forget the failures before them, so a server that dies once a day is not stopped for it", async () => {
  const lives = [{ ms: 0 }, { ms: 0 }, { ms: 0 }, { ms: 11 * MINUTE }, { ms: 0 }];
  const { starts, told } = await supervised(specWith(), lives);
  assert.equal(starts.length, 7, "3 failures, the healthy run, and then 3 retries of its own");
  assert.ok(told.includes("running 0") && told.includes("retrying 1 exit 1"));
  assert.equal(told.at(-1), "failed 4 exit 1");
});

test("HEY-261: a command that runs just short of 10 minutes each time is still stopped after 4", async () => {
  const { starts } = await supervised(specWith(), [{ ms: 10 * MINUTE - 1 }]);
  assert.equal(starts.length, 4);
});

testEach("HEY-261: an exit of 0 is the command's own end, and is not retried", [
  { name: "at once", ms: 0 },
  { name: "after an hour", ms: HOUR },
], async ({ ms }) => {
  const { starts, told } = await supervised(specWith(), [{ ms, exit: { isClean: true, detail: "exit 0" } }]);
  assert.deepEqual([starts.length, told.at(-1)], [1, "ended 0 exit 0"]);
});

test("HEY-261: the command is ended at the deadline, whatever its health, and the state says it was the limit", async () => {
  const { starts, ends, told, tookMs } = await supervised(specWith({ health: HEALTH, deadline: START + 30 * MINUTE }), [{}]);
  assert.deepEqual([starts, ends, tookMs], [[0], [30 * MINUTE], 30 * MINUTE]);
  assert.equal(told.at(-1), "limit 0");
});

test("HEY-261: a deadline that passes while a retry is waited for ends the process there, with no further start", async () => {
  const { starts, told, tookMs } = await supervised(specWith({ deadline: START + 3_000 }), [{ ms: 0 }]);
  assert.deepEqual([starts, tookMs], [[0, 1_000], 3_000]);
  assert.equal(told.at(-1), "limit 2");
});
