/** HEY-508: the cores held are asked for again before a copy starts, and parted among the copies that run */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { command } from "../../ticket-mode/jobserver/budget-command.test.support.ts";
import { main } from "../../ticket-mode/jobserver/budget-command.ts";
import { asked } from "../../ticket-mode/jobserver/desk.test.support.ts";
import type { CommandDependencies } from "../../ticket-mode/jobserver/index.types.ts";
import { askerOver, heldBy } from "./held-cores.ts";
import type { CopyKind, CopyPart, Cover, Held, HeldCoresSetup, MadeUpLease, TakePart, WaitingLease } from "./held-cores.types.ts";

const heldCoresOf = (setup: HeldCoresSetup) => heldBy(setup).take;

/** A lease held at first at `started` cores, of which it can use `most`, shared among `copies`: what the board was asked, what was said, and the answer and clock the test moves. */
function lease({ started, most = 4, copies = 1 }: MadeUpLease) {
  const board = { jobs: started, now: 1000, takes: 0, asked: [] as Array<[number, number | undefined]>, said: [] as string[] };
  const environment = { ATOMAUT_BUDGET_JOBS: String(started), ATOMAUT_BUDGET_SHARE: JSON.stringify(most === 0 ? {} : { most }) };
  const take = heldCoresOf({
    environment, copies, say: (words) => void board.said.push(words), now: () => board.now,
    ask: async (running, jobs) => {
      board.asked.push([running, jobs]);
      board.now += board.takes;
      return board.jobs;
    },
  });
  return { board, take };
}

const quotas = (...parts: CopyPart[]): number[] => parts.map((part) => part.quotaPercent);

/** Let every promise that can settle do so. */
const settled = (): Promise<void> => new Promise((done) => setImmediate(done));

test("HEY-508: the board is asked before the first copy, then not for 5 seconds, then again", async () => {
  const { board, take } = lease({ started: 1 });
  await takeAndGiveBack(take);
  board.jobs = 4;
  board.now += 4999;
  const early = await take();
  early.release();
  board.now += 1;
  const due = await take();
  assert.deepEqual([board.asked.length, quotas(early, due), due.told.ATOMAUT_BUDGET_JOBS], [2, [100, 400], "4"]);
  assert.deepEqual(board.said, ["break-check: holds 4 cores now (1 before)"]);
});

test("HEY-508: it says one core as one, and nothing while the number stands", async () => {
  const { board, take } = lease({ started: 2 });
  await takeAndGiveBack(take);
  board.jobs = 1;
  board.now += 5000;
  await take();
  assert.deepEqual(board.said, ["break-check: holds 1 core now (2 before)"]);
});

test("HEY-508: the board is told the cores of the running copies, rounded up, and 2 copies of 2.5 cores are 5", async () => {
  const { board, take } = lease({ started: 5, most: 8, copies: 2 });
  const first = await take();
  board.now += 5000;
  const second = await take();
  board.now += 5000;
  first.release();
  await take();
  assert.deepEqual(quotas(first, second), [250, 250]);
  assert.deepEqual(board.asked, [[0, 8], [3, 8], [3, 8]]);
});

test("HEY-508: a lease that grows from 2 to 4 leaves the running copy 1 core and gives the next one 2", async () => {
  const { board, take } = lease({ started: 2, copies: 2 });
  const running = await take();
  board.jobs = 4;
  board.now += 5000;
  const next = await take();
  assert.deepEqual(quotas(running, next), [100, 200]);
});

test("HEY-508: after a lease shrank to 1 while a copy runs, the next copy waits for it to end and then has 1", async () => {
  const { board, take } = lease({ started: 4, copies: 4 });
  const running = await take();
  board.jobs = 1;
  board.now += 5000;
  const taken: CopyPart[] = [];
  const waiting = (async () => {
    taken.push(await take());
  })();
  await settled();
  assert.equal(taken.length, 0);
  running.release();
  await waiting;
  assert.equal(present(taken[0], "the next copy waiting on the lease").quotaPercent, 100);
});

test("HEY-508: a copy gets no more than the running ones leave free, and at least a core of a lease smaller than its copies", async () => {
  const { board, take } = lease({ started: 4, copies: 2 });
  const wide = await take();
  board.jobs = 3;
  board.now += 5000;
  const narrow = await take();
  assert.deepEqual(quotas(wide, narrow), [200, 100]);
  const small = lease({ started: 2, copies: 4 });
  const only = await small.take();
  assert.equal(only.quotaPercent, 100);
});

test("HEY-508: two takes at once never have the same free core", async () => {
  const { take } = lease({ started: 3, copies: 2 });
  const parts = await Promise.all([take(), take()]);
  assert.deepEqual(quotas(...parts), [150, 150]);
});

test("HEY-508: a caller that named no --jobs never gets more than it started with", async () => {
  const { board, take } = lease({ started: 2, most: 0 });
  board.jobs = 9;
  const part = await take();
  assert.deepEqual([board.asked, part.quotaPercent, board.said], [[[0, undefined]], 200, []]);
});

test("HEY-508: after an ask slower than 5 seconds there is none for 60 seconds", async () => {
  const { board, take } = lease({ started: 1 });
  board.takes = 5001;
  await takeAndGiveBack(take);
  board.takes = 0;
  board.now += 59_999;
  await takeAndGiveBack(take);
  assert.equal(board.asked.length, 1);
  board.now += 1;
  await take();
  assert.equal(board.asked.length, 2);
});

test("HEY-508: an ask of 5 seconds is not a slow one", async () => {
  const { board, take } = lease({ started: 1 });
  board.takes = 5000;
  await takeAndGiveBack(take);
  await take();
  assert.equal(board.asked.length, 2);
});

test("HEY-508: a fixed lease is never asked, and each copy has an equal part of it", async () => {
  const take = heldCoresOf({ environment: { ATOMAUT_BUDGET_JOBS: "2" }, copies: 4, say: () => assert.fail("nothing is said"), ask: async () => assert.fail("nothing is asked") });
  const parts = [await take(), await take()];
  assert.deepEqual(quotas(...parts), [50, 50]);
});

test("HEY-508: left to itself it asks the board of its environment, and one that does not answer leaves what it started with", async () => {
  const environment = { ...process.env, ATOMAUT_BUDGET_JOBS: "2", ATOMAUT_BUDGET_SHARE: JSON.stringify({ startedJobs: 2, most: 4 }) };
  const part = await heldCoresOf({ environment, copies: 1, say: () => assert.fail("nothing changed") })();
  assert.equal(part.quotaPercent, 200);
});

/** What the board answers an elastic lease of 4 on a calm host that is told it can use `jobs`. */
async function shareOfALeaseToldItCanUse(jobs: number): Promise<number> {
  const made = await command({ scopes: false });
  let given = 0;
  const run: CommandDependencies["run"] = async (_argv, environment) => {
    given = await askerOver({ ...made.deps, env: environment })(0, jobs);
    return 0;
  };
  assert.equal(await main(["run", "--elastic", "--jobs=4", "--name=break-check", "--", "check"], { ...made.deps, run }), 0);
  return given;
}

test("HEY-508: the board is told the --jobs that the lease names", async () => {
  assert.equal(await shareOfALeaseToldItCanUse(2), 2);
});

/** Take a copy's cores as break-check does, inside a caller's elastic lease that names no `--jobs`, held to one core by another lease, which is released once the check has ended: what the caller's next ask is given. */
async function callersShareAfterACheck(): Promise<number> {
  const made = await command({ scopes: false });
  const [other] = asked(made.desk, { pid: 2, jobs: 11 }).answers;
  assert.ok(other);
  assert.ok(other.ok);
  let given = 0;
  const caller: CommandDependencies["run"] = async (_argv, environment) => {
    const ask = askerOver({ ...made.deps, env: environment });
    await takeAndGiveBack(heldCoresOf({ environment, copies: 1, say: () => {}, ask }));
    made.desk.release(other.lease.id);
    made.desk.sweep();
    made.world.now += 60_000;
    given = await ask(0, undefined);
    return 0;
  };
  assert.equal(await main(["run", "--elastic", "--name=caller", "--", "check"], { ...made.deps, run: caller }), 0);
  return given;
}

/** A copy that starts by `take` and ends at once. */
async function takeAndGiveBack(take: TakePart): Promise<void> {
  const part = await take();
  part.release();
}

test("HEY-508: after a check inside a caller's elastic lease that names no --jobs ends, that lease can grow as far as it could before", async () => {
  assert.equal(await callersShareAfterACheck(), 12);
});

test("HEY-526: while the copies have more than the cores held, each copy that ends is told to the board at once, none is stopped, and no copy starts above the new share", async () => {
  const { board, take } = lease({ started: 4, most: 4, copies: 4 });
  const running = [await take(), await take(), await take(), await take()];
  board.jobs = 2;
  board.now += 5000;
  let next: CopyPart | undefined;
  const waiting = (async () => {
    next = await take();
  })();
  await settled();
  const asked = board.asked.length;
  running[0].release();
  await settled();
  running[1].release();
  await settled();
  assert.deepEqual([board.asked.slice(asked), next], [[[3, 4], [2, 4]], undefined]);
  running[2].release();
  await waiting;
  assert.equal(present(next, "the next copy waiting on the lease").quotaPercent, 100);
});

test("HEY-526: a copy that ends with no other to start is told too, and one within the cores held waits its 5 seconds", async () => {
  const { board, take } = lease({ started: 4, copies: 4 });
  const running = [await take(), await take(), await take()];
  board.jobs = 1;
  board.now += 5000;
  const last = await Promise.race([take(), settled()]);
  assert.equal(last, undefined);
  const before = board.asked.length;
  running[0].release();
  await settled();
  assert.equal(board.asked.length, before + 1);
  const quiet = lease({ started: 4, copies: 4 });
  const part = await quiet.take();
  part.release();
  await settled();
  assert.equal(quiet.board.asked.length, 1);
});

test("HEY-526: after a slow answer a copy that ends is not told before the 60 seconds are over", async () => {
  const { board, take } = lease({ started: 4, copies: 4 });
  const running = [await take(), await take(), await take()];
  board.jobs = 1;
  board.takes = 5001;
  board.now += 5000;
  const waiting = take();
  await settled();
  const asked = board.asked.length;
  running[0].release();
  await settled();
  assert.equal(board.asked.length, asked);
  running[1].release();
  running[2].release();
  const last = await waiting;
  last.release();
});

test("HEY-526: at the end of a check, with no copy left to start, a copy that ends after 5 seconds asks, and the next one tells at once", async () => {
  const { board, take } = lease({ started: 4, copies: 4 });
  const running = [await take(), await take(), await take(), await take()];
  board.jobs = 1;
  board.now += 5000;
  const asked = board.asked.length;
  running[0].release();
  await settled();
  running[1].release();
  await settled();
  assert.deepEqual(board.asked.slice(asked), [[3, 4], [2, 4]]);
});

/** A lease of 4 cores on 4 copies whose board, once `hold` is called, answers 2 and only when the test lets it. */
function slowToAnswer() {
  const board = { asked: [] as number[], now: 1000, isHeld: false, answer: (): void => {} };
  const environment = { ATOMAUT_BUDGET_JOBS: "4", ATOMAUT_BUDGET_SHARE: JSON.stringify({ most: 4 }) };
  const take = heldCoresOf({
    environment, copies: 4, say: () => {}, now: () => board.now,
    ask: async (running) => {
      board.asked.push(running);
      if (!board.isHeld) return 4;
      await new Promise<void>((done) => void (board.answer = done));
      return 2;
    },
  });
  return { board, take };
}

test("HEY-526: a copy that ends while the board is asked is told as soon as the answer is in", async () => {
  const { board, take } = slowToAnswer();
  const running = [await take(), await take(), await take(), await take()];
  board.isHeld = true;
  board.now += 5000;
  const waiting = take();
  await settled();
  running[0].release();
  await settled();
  running[1].release();
  board.answer();
  await settled();
  assert.deepEqual(board.asked.slice(1), [4, 2]);
  board.answer();
  running[2].release();
  const next = await waiting;
  next.release();
});

/** Take `count` parts of `held`, one after the other, each of `kind`. */
async function parts(held: Held, count: number, kind: CopyKind = "first"): Promise<CopyPart[]> {
  const taken: CopyPart[] = [];
  for (let each = 0; each < count; each++) taken.push(await held.take(kind));
  return taken;
}

/** What the `board` of a lease is asked when the copies of `held` are next looked at, `later` by 5 seconds, as `cover`. */
async function lookedAt({ board, held, later }: ReturnType<typeof waitingLease>, cover: Cover | null): Promise<[number, number | undefined]> {
  later();
  await held.look(cover);
  return present(board.asked.at(-1), "the last request the board was asked");
}

/** A lease of `jobs` cores that can use `most` (0 for none named), or a fixed one when `isFixed`, shared among `copies` that can be told they wait: what the board was told, by a clock the test moves. */
function waitingLease({ most = 4, copies = 4, isFixed = false, jobs = 4 }: WaitingLease = {}) {
  const board = { now: 1000, jobs, asked: [] as Array<[number, number | undefined]> };
  const told = isFixed ? {} : { ATOMAUT_BUDGET_SHARE: JSON.stringify(most === 0 ? {} : { most }) };
  const held = heldBy({
    environment: { ATOMAUT_BUDGET_JOBS: String(jobs), ...told }, copies, say: () => {}, now: () => board.now,
    ask: async (running, named) => {
      board.asked.push([running, named]);
      return Math.min(board.jobs, named ?? board.jobs);
    },
  });
  const later = (): void => void (board.now += 5000);
  return { board, held, later };
}

test("HEY-533: while the copies wait each new one takes a core without waiting for a free one", async () => {
  const { held } = waitingLease();
  await parts(held, 4);
  await held.look({ cores: 2, isAllItCanUse: false });
  const more = [...(await parts(held, 2, "further")), ...(await parts(held, 1))];
  assert.deepEqual(quotas(...more), [100, 100, 100]);
});

test("HEY-533: while the copies wait the board is told the cores that cover them, never more than are held, and the --jobs named", async () => {
  const lease = waitingLease();
  await parts(lease.held, 4);
  assert.deepEqual(await lookedAt(lease, { cores: 3, isAllItCanUse: false }), [3, 4]);
  await parts(lease.held, 8, "further");
  assert.deepEqual(await lookedAt(lease, { cores: 9, isAllItCanUse: false }), [4, 4]);
});

test("HEY-533: with nothing left to start the board is told the cover as --jobs too, and the lease's own number again when there is or they compute", async () => {
  const lease = waitingLease();
  await parts(lease.held, 4);
  assert.deepEqual(await lookedAt(lease, { cores: 2, isAllItCanUse: true }), [2, 2]);
  assert.equal(lease.held.cores(), 2);
  assert.deepEqual(await lookedAt(lease, { cores: 2, isAllItCanUse: false }), [2, 4]);
  assert.equal(lease.held.cores(), 4);
  assert.deepEqual(await lookedAt(lease, null), [4, 4]);
});

test("HEY-533: a lease that names no --jobs is never told one", async () => {
  const lease = waitingLease({ most: 0 });
  await parts(lease.held, 1);
  assert.deepEqual(await lookedAt(lease, { cores: 1, isAllItCanUse: true }), [1, undefined]);
});

test("HEY-533: the board is asked by a look at most every 5 seconds, and not where no copy runs", async () => {
  const lease = waitingLease();
  await lease.held.look(null);
  assert.equal(lease.board.asked.length, 0);
  await parts(lease.held, 1);
  await lease.held.look(null);
  assert.equal(lease.board.asked.length, 1);
});

test("HEY-533: once the copies compute, a take waits for the further copies still running to leave a core free", async () => {
  const { board, held } = waitingLease({ jobs: 2, copies: 2, most: 2 });
  await held.look({ cores: 1, isAllItCanUse: false });
  const running = await parts(held, 4, "further");
  board.now += 5000;
  await held.look(null);
  const taken: CopyPart[] = [];
  const waiting = (async () => {
    taken.push(await held.take());
  })();
  await settled();
  for (const part of running.slice(0, 2)) part.release();
  await settled();
  assert.equal(taken.length, 0);
  running[2].release();
  await waiting;
  assert.equal(present(taken[0], "the next copy waiting on the lease").quotaPercent, 100);
});

test("HEY-533: a take that waits for a core goes on as soon as the copies only wait", async () => {
  const { held } = waitingLease({ jobs: 1, copies: 1, most: 1 });
  await held.take();
  const next = held.take();
  await settled();
  await held.look({ cores: 1, isAllItCanUse: false });
  const part = await next;
  assert.equal(part.quotaPercent, 100);
});

test("HEY-533: a further copy of a computing lease takes one core, not an equal part", async () => {
  const { held } = waitingLease({ jobs: 4, copies: 2 });
  const part = await held.take("further");
  assert.equal(part.quotaPercent, 100);
});

test("HEY-533: waiting copies over the cores held are told at once as each ends, and those within it wait 5 seconds, whatever their quotas", async () => {
  const lease = waitingLease();
  const running = await parts(lease.held, 4);
  await lookedAt(lease, { cores: 6, isAllItCanUse: false });
  const before = lease.board.asked.length;
  running[0].release();
  await settled();
  assert.equal(lease.board.asked.length, before + 1);
  const within = waitingLease();
  await within.held.look({ cores: 2, isAllItCanUse: false });
  const more = await parts(within.held, 12, "further");
  const asked = within.board.asked.length;
  more[0].release();
  await settled();
  assert.equal(within.board.asked.length, asked);
});

test("HEY-533: a fixed lease gets further copies, gives nothing back and is never asked", async () => {
  const { board, held } = waitingLease({ isFixed: true, jobs: 2, copies: 2 });
  await parts(held, 2);
  await held.look({ cores: 1, isAllItCanUse: true });
  const more = await parts(held, 3, "further");
  assert.deepEqual([quotas(...more), held.cores(), board.asked], [[100, 100, 100], 2, []]);
  await held.look(null);
  let next: CopyPart | undefined;
  void (async () => {
    next = await held.take();
  })();
  await settled();
  assert.equal(next, undefined);
});

test("HEY-533: two looks while the board is slow ask it once", async () => {
  let asks = 0;
  const slow = { answer: (): void => {} };
  const held = heldBy({
    environment: { ATOMAUT_BUDGET_JOBS: "2", ATOMAUT_BUDGET_SHARE: "{}" }, copies: 1, say: () => {}, everyMs: 0,
    ask: async () => {
      asks += 1;
      if (asks > 1) await new Promise<void>((done) => void (slow.answer = done));
      return 2;
    },
  });
  await held.take();
  const looks = [held.look(null), held.look(null)];
  await settled();
  slow.answer();
  await Promise.all(looks);
  assert.equal(asks, 2);
});

test("HEY-533: after cores are given back the lease keeps its room, and the cover can grow back into it", async () => {
  const lease = waitingLease();
  await parts(lease.held, 4);
  await lookedAt(lease, { cores: 2, isAllItCanUse: true });
  assert.deepEqual([lease.held.cores(), lease.held.room()], [2, 4]);
  assert.deepEqual(await lookedAt(lease, { cores: 3, isAllItCanUse: true }), [2, 3]);
  assert.deepEqual([lease.held.cores(), lease.held.room()], [3, 4]);
});

test("HEY-533: copies that compute again are not told to the board above the cores held for the further ones among them", async () => {
  const lease = waitingLease();
  await parts(lease.held, 2);
  await lookedAt(lease, { cores: 2, isAllItCanUse: false });
  await parts(lease.held, 8, "further");
  assert.deepEqual(await lookedAt(lease, null), [4, 4]);
});

test("HEY-533: at the end a lease told fewer --jobs is told its own number again, and one that was not is left", async () => {
  const lease = waitingLease();
  await parts(lease.held, 1);
  await lookedAt(lease, { cores: 2, isAllItCanUse: true });
  await lease.held.settle();
  assert.deepEqual(lease.board.asked.at(-1), [0, 4]);
  const whole = waitingLease();
  await parts(whole.held, 1);
  await whole.held.settle();
  assert.equal(whole.board.asked.length, 1);
});
