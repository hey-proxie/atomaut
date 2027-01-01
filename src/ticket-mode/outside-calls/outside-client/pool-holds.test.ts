/** HEY-692: a limit GitHub answers holds its own allowance until it returns, and its lines say what GitHub answered. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createCallLedger } from "../call-outcomes.ts";
import { GitHubOutageLines, quietRefusedRead } from "../outage-lines.ts";
import { createOutsideClient } from "../outside-client.ts";
import type { CallRefusal, ProgramExit } from "../outside-client.types.ts";
import { BREAKER_FAILURES } from "./breaker.ts";
import { isTransient } from "./failure-kind.ts";
import type { Calling } from "./pool-holds.test.types.ts";
import { RESET_BELIEVED_MS, RESET_GRACE_MS, UNTIMED_HOLD_MAX_MS, UNTIMED_HOLD_MS } from "./pool-holds.ts";
import { ServiceUnavailableError } from "./service-unavailable.ts";

const START = Date.parse("2027-01-01T17:43:00Z");
const MINUTE = 60_000;
const EXCEEDED = "API rate limit already exceeded for installation ID 170075049";
const OK: ProgramExit = { status: 0, stderr: "" };

const limit = (reset: number | null = null): ProgramExit => ({ status: 1, stderr: `gh: ${EXCEEDED}`, refusal: { kind: "gh pr list", pool: "graphql", status: 403, message: EXCEEDED, reset } });
const badGateway: CallRefusal = { kind: "REST read", pool: "rest", status: 502, message: "Bad Gateway", reset: null };
const failed502: ProgramExit = { status: 1, stderr: "HTTP 502: Bad Gateway", refusal: badGateway };

/** A board's client on a fake clock, its lines, and a call of an allowance that answers `exit`. */
function board() {
  const clock = { at: START };
  const lines: string[] = [];
  const undone: string[] = [];
  const outages = new GitHubOutageLines({ now: () => clock.at });
  outages.start({ log: (line) => { lines.push(line); }, undone: () => undone });
  const client = createOutsideClient({ now: () => clock.at, ledger: createCallLedger(() => clock.at), sleep: async () => {}, outages });
  const made = { count: 0 };
  const call = ({ exit = OK, pool = "graphql", once = false }: Calling = {}) =>
    client.call("github", async () => { made.count += 1; return exit; }, { exitOf: (answer: ProgramExit) => answer, pool, once });
  const advance = (ms: number): void => { clock.at += ms; };
  const isMade = async (pool = "graphql"): Promise<boolean> => {
    const before = made.count;
    await failureOf(call({ pool }));
    return made.count > before;
  };
  const heldFor = async (reset: number | null = null): Promise<number> => {
    await call({ exit: limit(reset) });
    const refused = await failureOf(call());
    assert.ok(refused instanceof ServiceUnavailableError);
    return refused.until - clock.at;
  };
  return { lines, undone, outages, client, call, made, advance, isMade, heldFor };
}

/** What `call` fails with, or null when it answers. */
async function failureOf(call: Promise<unknown>): Promise<Error | null> {
  try {
    await call;
    return null;
  } catch (error) {
    return error as Error;
  }
}

test("HEY-692: after one limit no call of that allowance is made until the reset, the other's are, and the first after it goes through", async () => {
  const made = board();
  const reset = START + 5 * MINUTE;
  assert.deepEqual(await made.call({ exit: limit(reset) }), limit(reset), "the refused call's own answer is the caller's");
  assert.equal(made.made.count, 1, "and it is not tried again");
  const refused = await failureOf(made.call());
  assert.ok(refused instanceof ServiceUnavailableError);
  assert.equal(isTransient(refused), true);
  assert.equal(refused.until, reset + RESET_GRACE_MS);
  assert.equal(refused.message, `GitHub is unavailable: its GraphQL limit is reached, so it is not asked again until 2027-01-01T17:48:02.000Z: gh pr list was refused (HTTP 403, "${EXCEEDED}", reset 2027-01-01T17:48:00.000Z)`);
  assert.equal(quietRefusedRead(`not read: ${refused.message}`), `not read: ${refused.message} level=info`);
  assert.equal(await made.isMade("rest"), true);
  made.advance(5 * MINUTE + RESET_GRACE_MS - 1);
  assert.equal(await made.isMade(), false);
  made.advance(1);
  assert.equal(await made.isMade(), true);
  assert.deepEqual(made.lines, [
    `GitHub is not answering GraphQL calls: gh pr list was refused (HTTP 403, "${EXCEEDED}", reset 2027-01-01T17:48:00.000Z), so they are not made again until 2027-01-01T17:48:02.000Z level=warn`,
    "GitHub answers GraphQL calls again, after 5 minutes 2 seconds; 2 reads waited level=info",
  ]);
});

test("HEY-692: a refused write of a spent allowance says it was not made, stays an error and is no read that waited", async () => {
  const made = board();
  await made.call({ exit: limit(START + MINUTE) });
  const refused = await failureOf(made.call({ once: true }));
  assert.equal(refused?.message, `GitHub is unavailable: its GraphQL limit is reached until 2027-01-01T17:44:02.000Z, so this write was not made: gh pr list was refused (HTTP 403, "${EXCEEDED}", reset 2027-01-01T17:44:00.000Z)`);
  assert.equal(quietRefusedRead(refused?.message ?? ""), refused?.message);
  made.advance(2 * MINUTE);
  await made.call();
  assert.match(made.lines.at(-1) ?? "", /; 0 reads waited/);
});

test("HEY-692: a limit with no reset holds 60 seconds, doubled at each one in a row up to 15 minutes, and an answer starts again", async () => {
  const made = board();
  const held: number[] = [];
  for (let at = 0; at < 6; at += 1) {
    held.push(await made.heldFor());
    made.advance(held[at]);
  }
  assert.deepEqual(held, [1, 2, 4, 8, 15, 15].map((minutes) => minutes * MINUTE));
  assert.deepEqual([UNTIMED_HOLD_MS, UNTIMED_HOLD_MAX_MS], [MINUTE, 15 * MINUTE]);
  await made.call();
  assert.equal(await made.heldFor(), UNTIMED_HOLD_MS);
  assert.match(made.lines[0], /\(HTTP 403, "[^"]+", no reset time given\), so they are not made again until /);
});

test("HEY-692: a reset in the past or over 65 minutes ahead is not believed", async () => {
  for (const [reset, held] of [[START, UNTIMED_HOLD_MS], [START - 1, UNTIMED_HOLD_MS], [START + RESET_BELIEVED_MS, RESET_BELIEVED_MS + RESET_GRACE_MS], [START + RESET_BELIEVED_MS + 1, UNTIMED_HOLD_MS]]) {
    assert.equal(await board().heldFor(reset), held, String(reset - START));
  }
});

test("HEY-692: calls refused together are one refusal, a later reset among them extends the hold, and an answer to a call made before it ends nothing", async () => {
  const made = board();
  const answers = [limit(), limit(), OK];
  await Promise.all(answers.map((answer) => made.call({ exit: answer })));
  assert.equal(await made.isMade(), false, "the late success ended nothing");
  made.advance(UNTIMED_HOLD_MS);
  assert.equal(await made.heldFor(), 2 * UNTIMED_HOLD_MS, "the two together counted once");
  const extended = board();
  await Promise.all([extended.call({ exit: limit() }), extended.call({ exit: limit(START + 5 * MINUTE) }), extended.call({ exit: limit() })]);
  const refused = await failureOf(extended.call());
  assert.equal((refused as ServiceUnavailableError).until, START + 5 * MINUTE + RESET_GRACE_MS, "a later one with no reset does not shorten it");
  assert.equal(extended.lines.length, 1);
});

test("HEY-692: ten limits in a row open no breaker, and one account's limit holds no other's", async () => {
  const made = board();
  for (let at = 0; at < BREAKER_FAILURES; at += 1) {
    await made.call({ exit: limit() });
    made.advance(UNTIMED_HOLD_MAX_MS);
  }
  await made.call({ exit: limit() });
  assert.equal(await made.isMade("rest"), true);
  assert.equal(await made.isMade("graphql@reviewer"), true);
  assert.equal(await made.isMade(), false);
});

test("HEY-692: a limit ends at an answer of its own allowance, a refusal such as a 404 included, and not at another's", async () => {
  const made = board();
  await made.call({ exit: limit() });
  made.advance(UNTIMED_HOLD_MS);
  await made.call({ pool: "rest" });
  await made.call({ exit: { status: 1, stderr: "HTTP 502: Bad Gateway" } });
  assert.equal(made.lines.length, 1);
  await made.call({ exit: { status: 1, stderr: "gh: Not Found (HTTP 404)" } });
  assert.match(made.lines.at(-1) ?? "", /^GitHub answers GraphQL calls again/);
});

test("HEY-692: a limit 10 minutes old is one error, and repeated reads hand theirs to it", async () => {
  const made = board();
  made.undone.push("reviews are not read");
  await made.call({ exit: limit(START + 30 * MINUTE) });
  assert.equal(made.outages.isOn("github"), true);
  made.advance(10 * MINUTE);
  await made.isMade();
  await made.isMade();
  assert.deepEqual(made.lines.filter((line) => line.endsWith("level=error")), ["GitHub has not answered GraphQL calls for 10 minutes 0 seconds, so meanwhile: reviews are not read level=error"]);
  const other = board();
  await other.call({ exit: limit(START + 30 * MINUTE) });
  other.outages.errorSaid("github");
  other.advance(10 * MINUTE);
  await other.isMade();
  assert.equal(other.lines.length, 1);
});

test("HEY-692: a limit whose hold has passed with no call since is not going on, and a later outage writes no error for it", async () => {
  const made = board();
  await made.call({ exit: limit(START + MINUTE), pool: "search" });
  made.advance(2 * 60 * MINUTE);
  assert.equal(made.outages.isOn("github"), false);
  made.outages.sayError();
  await made.call({ exit: failed502, pool: "rest", once: true });
  assert.deepEqual(made.lines.filter((line) => line.endsWith("level=error")), []);
});

test("HEY-692: a limit met long after an earlier hold passed is a new one, with its own warning and its own age", async () => {
  const made = board();
  await made.call({ exit: limit(START + MINUTE), pool: "search" });
  made.advance(2 * 60 * MINUTE);
  await made.call({ exit: limit(), pool: "search" });
  assert.deepEqual(made.lines.map((line) => line.split(" level=").at(-1)), ["warn", "warn"]);
});

test("HEY-692: a due error is written for the outage that is 10 minutes old, and for no younger one", async () => {
  const made = board();
  await made.call({ exit: limit(START + 30 * MINUTE) });
  made.advance(10 * MINUTE);
  await made.call({ exit: limit(START + 30 * MINUTE), pool: "rest" });
  assert.deepEqual(made.lines.filter((line) => line.endsWith("level=error")).map((line) => line.split(",", 1)[0]), ["GitHub has not answered GraphQL calls for 10 minutes 0 seconds"]);
});

test("HEY-692: another service's limit writes nothing and ends nothing", () => {
  const made = board();
  const hold = { until: START, refusal: limit().refusal as CallRefusal, isUsedUp: false };
  made.outages.limited("linear", "graphql", hold);
  made.outages.limited("github", "graphql", hold);
  made.outages.limitEnded("linear", "graphql");
  made.outages.limitEnded("github", "rest");
  assert.equal(made.lines.length, 1);
  assert.equal(made.outages.isOn("linear"), false);
});

test("HEY-692: a limit that nothing describes, or of a call that names no allowance, is tried again as before", async () => {
  const made = board();
  await made.call({ exit: { status: 1, stderr: "HTTP 429" } });
  assert.equal(made.made.count, 4);
  let unnamed = 0;
  await made.client.call("github", async () => { unnamed += 1; return limit(); }, { exitOf: (answer: ProgramExit) => answer });
  assert.equal(unnamed, 4);
  assert.equal(await made.isMade(), true);
  assert.deepEqual(made.lines, []);
});

test("HEY-692: an open breaker's lines and refusals name the last call, its status and GitHub's message", async () => {
  const made = board();
  for (let at = 0; at < BREAKER_FAILURES; at += 1) await made.call({ exit: failed502, pool: "rest", once: true });
  const said = 'the last a REST read (HTTP 502, "Bad Gateway")';
  assert.deepEqual(made.lines, [`GitHub is not answering: 10 calls in a row failed, ${said}, so it is asked again every 30 seconds until it answers level=warn`]);
  await assert.rejects(made.call(), { message: `GitHub is unavailable: 10 calls in a row failed, so it is not asked again until 2027-01-01T17:43:30.000Z: ${said}` });
  await assert.rejects(made.call({ once: true }), { message: `GitHub is unavailable: 10 calls in a row failed, so this write was not made: ${said}` });
});

test("HEY-692: an hourly allowance with nothing left is said to be used up until the reset, in the line and in every refusal", async () => {
  const made = board();
  const spent: ProgramExit = { ...limit(), refusal: { ...(limit(START + 10 * MINUTE).refusal as CallRefusal), isSpent: true } };
  await made.call({ exit: spent });
  const words = "GitHub's hourly allowance is used up until 2027-01-01T17:53:02.000Z";
  const answered = `gh pr list was refused (HTTP 403, "${EXCEEDED}", reset 2027-01-01T17:53:00.000Z)`;
  assert.deepEqual(made.lines, [`GitHub is not answering GraphQL calls: ${answered}. ${words}, so they are not made again before then level=warn`]);
  const read = `GitHub is unavailable: ${words} (the GraphQL one), so it is not asked again until 2027-01-01T17:53:02.000Z: ${answered}`;
  await assert.rejects(made.call(), { message: read });
  assert.equal(quietRefusedRead(read), `${read} level=info`);
  await assert.rejects(made.call({ once: true }), { message: `GitHub is unavailable: ${words} (the GraphQL one) until 2027-01-01T17:53:02.000Z, so this write was not made: ${answered}` });
});
