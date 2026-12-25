// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every Linear call is a function the test gives, and the clock is driven by hand
/** HEY-402: a page read's wait on Linear is timed apart from the board's own time, from the call through the minute record to the doctor's row. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loopRows } from "../../install/doctor/doctor-loop.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createLoopRecorder, loopMinutesPath } from "../instance-health/loop-minutes.ts";
import { trackerReads } from "../read-routes/tracker-reads.ts";
import type { People, TicketSource } from "../ticket-source/source.ts";
import { createCallLedger } from "./call-outcomes.ts";
import { createOutsideClient } from "./outside-client.ts";
import { timedApartFromTracker } from "./tracker-wait.ts";
import type { TimerRun, Timing } from "./tracker-wait.types.ts";
import type { CallAnswer, DrivenTimer, LinearWork, PeopleAnswer } from "./tracker-wait.test.types.ts";

const noAnswer: PeopleAnswer = () => {};

const AT = Date.UTC(2026, 11, 25, 11, 22);

/** A clock and its timers, moved by hand. `pass` moves it with the loop free, so each timer fires on time; `hold` moves it with the loop held, so a timer fires once, late. */
function drivenClock() {
  let at = 0;
  const timers = new Set<DrivenTimer>();
  const fireDue = () => {
    for (const timer of timers) if (timer.due <= at) { timer.due = at + timer.ms; timer.run(); }
  };
  return {
    seams: {
      now: () => at,
      schedule: (run: TimerRun, ms: number) => {
        const timer = { run, ms, due: at + ms };
        timers.add(timer);
        return () => { timers.delete(timer); };
      },
    },
    pass: (ms: number) => { for (let moved = 0; moved < ms; moved += 1) { at += 1; fireDue(); } },
    hold: (ms: number) => { at += ms; fireDue(); },
    running: () => timers.size,
  };
}

/** A Linear call through a client of its own, whose one attempt is `answer`. */
const linearCall = <T>(answer: LinearWork<T>): Promise<T> => createOutsideClient({ ledger: createCallLedger() }).call("linear", answer, { once: true });

/** The doctor's "page reads" row over a minute record that holds one `/api/search` timed as `timing`: it took `ms`, `ownMs` of them the board's. */
async function rowFor({ ms, ownMs }: Timing) {
  const path = loopMinutesPath(temporaryDirectory("tracker-wait-"));
  const recorder = createLoopRecorder({ path, live: () => 1 });
  recorder.read("/api/search", ms, ownMs);
  await recorder.minute({ at: AT, p99Ms: 1 });
  return loopRows(readFileSync(path, "utf8"), AT, path).find(({ name }) => name === "page reads");
}

test("a search that waits 4 s on Linear with the loop free passes, and doctor says Linear was slow", async () => {
  const clock = drivenClock();
  const timing = await timedApartFromTracker(() => linearCall(async () => clock.pass(4235)), clock.seams);
  const row = await rowFor(timing);
  assert.equal(row?.ok, true, row?.detail);
  assert.match(row?.detail ?? "", /Linear was slow: \/api\/search waited p99 4235 ms/);
});

test("a route that holds the request thread fails, while a Linear call is out too", async () => {
  const clock = drivenClock();
  const alone = await timedApartFromTracker(async () => clock.hold(300), clock.seams);
  const midCall = await timedApartFromTracker(() => linearCall(async () => {
    clock.pass(1000);
    clock.hold(300);
    clock.pass(1000);
  }), clock.seams);
  for (const timing of [alone, midCall]) {
    const row = await rowFor(timing);
    assert.deepEqual([row?.ok, row?.fix], [false, "the request thread answers this route too slowly: file a ticket naming it"], row?.detail);
  }
});

test("every hold while a call is out is the board's own time, not only the longest", async () => {
  const clock = drivenClock();
  const timing = await timedApartFromTracker(() => linearCall(async () => {
    for (const held of [150, 150, 150]) { clock.pass(100); clock.hold(held); }
  }), clock.seams);
  assert.deepEqual([timing.ownMs, timing.waitedMs], [450, 300]);
});

test("a hold the timer saw only part of is charged whole, so 215 ms is not read as under the limit", async () => {
  const clock = drivenClock();
  const timing = await timedApartFromTracker(() => linearCall(async () => clock.hold(215)), clock.seams);
  assert.equal(timing.ownMs, 215);
});

test("the small delays of a free loop are no hold, however many there are", async () => {
  const clock = drivenClock();
  const timing = await timedApartFromTracker(() => linearCall(async () => {
    for (let delay = 0; delay < 100; delay += 1) clock.hold(40);
  }), clock.seams);
  assert.deepEqual([timing.ownMs, timing.waitedMs], [0, 4000], "each look was 20 ms late, which is not more than a hold");
});

test("calls side by side are waited on once, and a hold in a later stretch is the board's own time", async () => {
  const clock = drivenClock();
  const sideBySide = async () => {
    const answers: CallAnswer[] = [];
    const calls = [1, 2].map(() => linearCall(() => new Promise<void>((answer) => { answers.push(answer); })));
    await new Promise((done) => { setImmediate(done); });
    clock.pass(500);
    for (const answer of answers) answer();
    await Promise.all(calls);
  };
  const timing = await timedApartFromTracker(async () => {
    await sideBySide();
    clock.pass(30);
    await linearCall(async () => { clock.hold(120); clock.pass(400); });
  }, clock.seams);
  assert.deepEqual(timing, { ms: 1050, ownMs: 150, waitedMs: 900 }, "30 ms between the calls, and the 120 ms hold");
});

test("a call that fails still ends its stretch, and the board's time after it is its own", async () => {
  const clock = drivenClock();
  const timing = await timedApartFromTracker(async () => {
    await assert.rejects(linearCall(async () => { clock.pass(100); throw new Error("Linear refused"); }), /refused/);
    clock.pass(250);
  }, clock.seams);
  assert.deepEqual([timing.ownMs, timing.waitedMs, clock.running()], [250, 100, 0]);
});

test("work that throws, or ends with a call still out, leaves no timer running", async () => {
  const clock = drivenClock();
  const answers: CallAnswer[] = [];
  const calls: Promise<void>[] = [];
  const leftOut = () => {
    calls.push(linearCall(() => new Promise<void>((answer) => { answers.push(answer); })));
    return new Promise((done) => { setImmediate(done); });
  };
  await assert.rejects(timedApartFromTracker(async () => { await leftOut(); throw new Error("the route failed"); }, clock.seams), /the route failed/);
  await timedApartFromTracker(leftOut, clock.seams);
  assert.equal(clock.running(), 0);
  for (const answer of answers) answer();
  await Promise.all(calls);
});

test("a call to GitHub is the board's own time", async () => {
  const clock = drivenClock();
  const client = createOutsideClient({ ledger: createCallLedger() });
  const timing = await timedApartFromTracker(() => client.call("github", async () => clock.pass(300)), clock.seams);
  assert.deepEqual([timing.ownMs, timing.waitedMs], [300, 0]);
});

test("a second reading of who holds the tickets, joined to the first's call, is not blamed for Linear's time", async () => {
  const clock = drivenClock();
  let answer: PeopleAnswer = noAnswer;
  const source = { people: () => linearCall(() => {
    const { promise, resolve } = Promise.withResolvers<People>();
    answer = resolve;
    return promise;
  }) } as unknown as TicketSource;
  const reads = trackerReads(source, { pick: "assigned" });
  const first = reads.whoHolds();
  const second = timedApartFromTracker(() => reads.whoHolds(), clock.seams);
  await new Promise((done) => { setImmediate(done); });
  clock.pass(12_000);
  answer({} as People);
  await first;
  const { ownMs, waitedMs } = await second;
  assert.deepEqual([ownMs, waitedMs], [0, 12_000]);
});
