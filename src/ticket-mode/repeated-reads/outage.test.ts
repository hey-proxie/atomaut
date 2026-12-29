/** HEY-448's Done-when: a short GitHub outage over three runs writes no error, a long one writes one and a line at its end, and `check_in`'s "Errors since" says the same. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { fakeBoard } from "../../mcp/board/fake-board.test.support.ts";
import { checkInTools } from "../../mcp/check-in/check-in-tool.ts";
import { JournalTally } from "../../monitoring/own-journal/tally.ts";
import { watchCiSpend } from "../ci-spend/watch.ts";
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import { GitHubOutageLines } from "../outside-calls/outage-lines.ts";
import { createOutsideClient } from "../outside-calls/outside-client.ts";
import { captureStderr } from "../pool/fixtures/run-setup-fixture.test.support.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { releaseReviewers } from "../pool-reviewers/pool-reviewers/release.ts";
import { readsOf } from "./board-reads.ts";
import { RepeatedReads } from "./repeated-reads.ts";
import type { Plan, Said } from "./repeated-reads-fixture.types.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const START = Date.parse("2026-12-26T16:53:00Z");
const PULL = "https://github.com/a11ign/one/pull/1";
const REPOSITORIES = ["a11ign/one", "a11ign/two"];

test("HEY-448: a 50-second outage over three runs writes one info line and no error, and check_in lists none", async () => {
  const made = await outage({ lasting: 50 * SECOND, every: 25 * SECOND });
  assert.deepEqual(made.lines.map(({ line }) => line), ["ticket:serve: A-1: the workflow runs on a-1 in a11ign/one could not be read, so its CI was not counted; the next sweep asks again level=info"]);
  const text = await checkIn(made);
  assert.ok(!text.includes("Errors since"), text);
});

test("HEY-448: a 15-minute outage writes one error that names what is not done, and one line at its end; check_in lists it once", async () => {
  const made = await outage({ lasting: 15 * MINUTE, every: 3 * MINUTE });
  const error = "ticket:serve: GitHub has not answered for 12 minutes, so meanwhile: the CI that pushes cost is not counted; reviewers of merged or closed pull requests are kept level=error";
  assert.deepEqual(errorsOf(made.lines), [error]);
  assert.deepEqual(made.lines.map(({ line }) => line).slice(1), [error, "ticket:serve: GitHub answers again, after 18 minutes level=info"]);
  const text = await checkIn(made);
  assert.match(text, /Errors since [^\n]*\n[^\n]*GitHub has not answered/);
  assert.equal(text.split("GitHub has not answered").length - 1, 1, text);
});

test("HEY-503: with the breaker's outage on, three sweeps' reads repeated for 15 minutes write one error that says what is not done, and one end line", async () => {
  const made = await outage({ lasting: 15 * MINUTE, every: MINUTE, breakerFailures: 1 });
  const errors = errorsOf(made.lines);
  assert.deepEqual(errors, ["GitHub has not answered for 10 minutes 0 seconds, so meanwhile: the CI that pushes cost is not counted; reviewers of merged or closed pull requests are kept level=error"]);
  assert.deepEqual(made.lines.map(({ line }) => line).filter((line) => line.includes("answers again")), ["GitHub answers again, after 16 minutes 0 seconds; 96 reads waited level=info"]);
});

test("HEY-503: reads so sparse that the breaker is not yet open write their own error, and the breaker's outage adds none", () => {
  const clock = { at: START };
  const lines: string[] = [];
  const log = (line: string): void => { lines.push(line); };
  const calls = createCallLedger(() => clock.at);
  const outages = new GitHubOutageLines({ now: () => clock.at });
  outages.start({ log, undone: () => [] });
  const reads = new RepeatedReads({ now: () => clock.at, calls, log, outages });
  const missTenMinutesApart = (failures: number): void => {
    calls.observe("github", true);
    outages.noted("github", { failures, isOpen: false, retryMs: 30 * SECOND });
    reads.missed({ key: "a", service: "github", words: "a was not read", undone: "a is not done", everyMs: 10 * MINUTE });
    clock.at += 10 * MINUTE;
  };
  for (const failures of [1, 2]) missTenMinutesApart(failures);
  outages.noted("github", { failures: 10, isOpen: true, retryMs: 30 * SECOND });
  calls.observe("github", false);
  outages.noted("github", { failures: 0, isOpen: false, retryMs: 30 * SECOND });
  reads.answered("a");
  assert.equal(lines.filter((line) => line.endsWith("level=error")).length, 1, lines.join("\n"));
  assert.equal(lines.filter((line) => line.includes("answers again")).length, 1, lines.join("\n"));
});

/** What `check_in` says of the errors when the store holds `lines` of the board's unit, at the time of its `clock`. */
async function checkIn({ lines, clock }: Awaited<ReturnType<typeof outage>>): Promise<string> {
  const tally = new JournalTally({ sinceMs: START - MINUTE }, "box", () => clock.at);
  for (const { line, at } of lines) tally.add(JSON.stringify({ MESSAGE: line, _SYSTEMD_USER_UNIT: "atomaut-instance.service", __REALTIME_TIMESTAMP: String(at * 1000) }));
  const since = START - MINUTE;
  const stand = fakeBoard({ [`GET /api/monitoring/errors?since=${since}`]: tally.read() });
  const { text } = await checkInTools({ board: stand, now: () => since + 20 * MINUTE })[0].call({});
  return text;
}

/** An outage swept every `every` ms for `lasting` ms, then one sweep once GitHub answers, over a client whose breaker opens after `breakerFailures`. */
async function outage({ lasting, every, breakerFailures }: Plan) {
  const made = board(breakerFailures);
  for (let at = 0; at <= lasting; at += every) {
    await made.sweep();
    made.advance(every);
  }
  await made.recover();
  return made;
}

/** A board with three live runs of two repositories each and one reviewer, over a code host that answers only while it is up, through a client whose breaker opens after `breakerFailures`. */
function board(breakerFailures = Infinity) {
  const clock = { at: START };
  const github = { isUp: false };
  const calls = createCallLedger(() => clock.at);
  const lines: Said[] = [];
  const outages = new GitHubOutageLines({ now: () => clock.at });
  const client = createOutsideClient({ now: () => clock.at, ledger: calls, sleep: async () => {}, breakerFailures, retryWaitsMs: [], outages });
  const ask = (): Promise<void> => (github.isUp ? Promise.resolve() : Promise.reject(new TypeError("fetch failed")));
  const answer = async <Read>(read: Read): Promise<Read | null> => {
    try {
      await client.call("github", ask);
      return read;
    } catch {
      return null;
    }
  };
  let queue = { entries: ["A-1", "A-2", "A-3"].map((key) => ({ ticket: { key, branch: key.toLowerCase() }, phase: "running", repos: REPOSITORIES })), max: 3, paused: false };
  const context = {
    now: () => clock.at, calls, outages,
    store: { get: () => queue, set: (next: typeof queue) => { queue = next; } },
    settings: { stateDir: temporaryDirectory("repeated-reads-"), clones: {}, ciBudgetMinutes: 0 },
    codeHost: { readBranchCi: () => answer([]), readPullState: () => answer("OPEN") },
    reviewer: { listedPulls: () => Promise.resolve([PULL]) },
    closing: new Map(), reviewerStarted: new Set(), reviewerRereviewed: new Set(), reviewerReposts: new Map(), reviewerMemory: { carried: new Map() },
  } as unknown as PoolContext;
  outages.start({ log: (line) => { lines.push({ line, at: clock.at }); }, undone: () => readsOf(context).undoneOf("github") });
  const sweep = async (): Promise<void> => {
    const said = await captureStderr(async () => {
      await watchCiSpend(context);
      await releaseReviewers(context);
    });
    lines.push(...said.map((line) => ({ line: line.trimEnd(), at: clock.at })));
  };
  const recover = async (): Promise<void> => {
    github.isUp = true;
    await sweep();
  };
  const advance = (ms: number): void => { clock.at += ms; };
  return { sweep, recover, advance, lines, clock };
}

const errorsOf = (lines: readonly Said[]) => lines.map(({ line }) => line).filter((line) => line.endsWith("level=error"));
