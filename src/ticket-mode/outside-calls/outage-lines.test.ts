/** HEY-503: an outage of GitHub is one warning, one line at its end, and one error only when it lasts 10 minutes. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { readCheckLogAsync } from "../../../plugins/github/checks/check-runs.ts";
import { createCallLedger } from "./call-outcomes.ts";
import { GitHubOutageLines, quietRefusedRead, readRefusalWords, writeRefusalWords } from "./outage-lines.ts";
import { createOutsideClient } from "./outside-client.ts";
import type { CallOptions } from "./outside-client.types.ts";
import { BREAKER_FAILURES, BREAKER_OPEN_MS } from "./outside-client/breaker.ts";
import { ServiceUnavailableError } from "./outside-client/service-unavailable.ts";

const JOB_URL = "https://github.com/owner/repo/actions/runs/1/job/2";
const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** A board's client with a fake clock, over a GitHub that answers only while `isUp`, and every line logged of it. */
function board() {
  const clock = { at: Date.parse("2026-12-27T18:57:38Z") };
  const github = { isUp: false };
  const lines: string[] = [];
  const log = (line: string): void => { lines.push(line); };
  const undone: string[] = [];
  const outages = new GitHubOutageLines({ now: () => clock.at });
  outages.start({ log, undone: () => undone });
  const client = createOutsideClient({ now: () => clock.at, ledger: createCallLedger(() => clock.at), sleep: async () => {}, retryWaitsMs: [], outages });
  const gh = (options: Pick<CallOptions<string>, "once"> = {}) => client.call("github", () => (github.isUp ? Promise.resolve("ok") : Promise.reject(new TypeError("fetch failed"))), options);
  const read = () => readCheckLogAsync(JOB_URL, () => gh(), { log });
  const open = async (): Promise<void> => {
    for (let at = 0; at < BREAKER_FAILURES; at += 1) await assert.rejects(gh());
  };
  const advance = (ms: number): void => { clock.at += ms; };
  return { github, lines, undone, gh, read, open, advance, outages };
}

const errorsOf = (lines: readonly string[]) => lines.filter((line) => line.endsWith(" level=error"));

test("HEY-503: 20 reads refused in one outage give one warning, and one line at its end", async () => {
  const made = board();
  await made.open();
  for (let at = 0; at < 20; at += 1) assert.equal(await made.read(), null);
  made.advance(BREAKER_OPEN_MS);
  await assert.rejects(made.gh(), "the probe fails, and the outage is the same one");
  made.github.isUp = true;
  made.advance(BREAKER_OPEN_MS);
  assert.equal(await made.read(), "ok");
  assert.equal(await made.read(), "ok");
  assert.deepEqual(made.lines, [
    "GitHub is not answering: 10 calls in a row failed, so it is asked again every 30 seconds until it answers level=warn",
    "GitHub answers again, after 1 minute 0 seconds; 20 reads waited level=info",
  ]);
});

test("HEY-503: an outage of 11 minutes gives exactly one error", async () => {
  const made = board();
  await made.open();
  for (let at = 0; at < 22; at += 1) {
    made.advance(BREAKER_OPEN_MS);
    await assert.rejects(made.gh());
  }
  assert.deepEqual(errorsOf(made.lines), ["GitHub has not answered for 10 minutes 0 seconds, so meanwhile: what reads it or writes to it is not being done level=error"]);
});

test("HEY-503: an outage of 9 minutes gives no error, and a quiet board's late answer adds none", async () => {
  const made = board();
  await made.open();
  made.advance(9 * MINUTE);
  await assert.rejects(made.gh());
  made.advance(60 * MINUTE);
  made.github.isUp = true;
  await made.gh();
  assert.deepEqual(errorsOf(made.lines), []);
});

test("HEY-503: the error says what is not being done, and a refused call 10 minutes on writes it", async () => {
  const made = board();
  await made.open();
  made.undone.push("CI is not counted", "reviewers are kept");
  made.advance(10 * MINUTE);
  await assert.rejects(made.gh());
  assert.deepEqual(errorsOf(made.lines), ["GitHub has not answered for 10 minutes 0 seconds, so meanwhile: CI is not counted; reviewers are kept level=error"]);
  const other = board();
  other.outages.noted("github", { failures: 10, isOpen: true, retryMs: BREAKER_OPEN_MS });
  other.advance(10 * MINUTE);
  other.outages.refused("github", { isWrite: true });
  assert.equal(errorsOf(other.lines).length, 1);
});

test("HEY-503: a refused write is not counted as a read that waited, and says it was not made", async () => {
  const made = board();
  await made.open();
  await assert.rejects(made.gh({ once: true }), { message: "GitHub is unavailable: 10 calls in a row failed, so this write was not made" });
  await assert.rejects(made.gh(), /so it is not asked again until 2026-12-27T18:58:08\.000Z$/);
  made.github.isUp = true;
  made.advance(BREAKER_OPEN_MS);
  await made.gh();
  assert.equal(made.lines.at(-1), "GitHub answers again, after 30 seconds; 1 read waited level=info");
});

test("HEY-503: a failure that never opened the breaker writes nothing, and the next outage starts its own clock", async () => {
  const made = board();
  await assert.rejects(made.gh());
  made.github.isUp = true;
  await made.gh();
  made.advance(20 * MINUTE);
  made.github.isUp = false;
  await made.open();
  assert.deepEqual(made.lines.map((line) => line.split(":", 1)[0]), ["GitHub is not answering"]);
});

test("HEY-503: another service's breaker writes nothing, and lines not started are not on", async () => {
  const lines: string[] = [];
  const silent = new GitHubOutageLines();
  silent.noted("github", { failures: 10, isOpen: true, retryMs: 1 });
  assert.equal(silent.isOn("github"), false);
  silent.start({ log: (line) => { lines.push(line); }, undone: () => [] });
  assert.equal(silent.isOn("github"), true);
  assert.equal(silent.isOn("linear"), false);
  silent.noted("linear", { failures: 0, isOpen: false, retryMs: 1 });
  silent.refused("linear", { isWrite: false });
  assert.equal(silent.isOn("github"), true, "Linear's answer does not end GitHub's outage");
  assert.deepEqual(lines, []);
});

test("HEY-503: a Linear write through an open breaker keeps the words it had", () => {
  assert.match(new ServiceUnavailableError({ service: "linear", failures: 10, until: 0 }).message, /^Linear is unavailable: 10 calls in a row failed, so it is not asked again until /);
});

test("HEY-503: a line quoting a refused read states info; a refused write and a stated level are left", () => {
  const read = readRefusalWords("GitHub", 12, 0);
  assert.equal(quietRefusedRead(`CI could not be read: ${read}`), `CI could not be read: ${read} level=info`);
  for (const line of [
    `CI was not rerun: ${writeRefusalWords("GitHub", 12)}`,
    `CI could not be read: ${read}; it has failed for 10 minutes level=error`,
    `CI could not be read: ${read} level=warn`,
    readRefusalWords("Linear", 12, 0),
    "CI could not be read: gh: Not Found (HTTP 404)",
    `A-1 crashed: ${read} error=run-crashed ticket=A-1`,
    `reviewer not started: ${read} error=reviewer-start-failed ticket=A-1 run=r1`,
  ]) assert.equal(quietRefusedRead(line), line);
});

test("HEY-503: an error another wrote for the outage is not written again", async () => {
  const made = board();
  await made.open();
  made.outages.errorSaid("linear");
  made.advance(10 * MINUTE);
  made.outages.errorSaid("github");
  await assert.rejects(made.gh());
  assert.deepEqual(errorsOf(made.lines), []);
});

test("HEY-503: a Linear write refused by the client keeps Linear's words", async () => {
  const client = createOutsideClient({ ledger: createCallLedger(), breakerFailures: 1, retryWaitsMs: [] });
  const write = () => client.call("linear", () => Promise.reject(new TypeError("fetch failed")), { once: true });
  await assert.rejects(write());
  await assert.rejects(write(), { message: /^Linear is unavailable: 1 calls in a row failed, so it is not asked again until / });
});

test("HEY-503: a refusal of another service is no read that waited, and nothing is written with no outage or unstarted lines", async () => {
  const made = board();
  made.outages.refused("github", { isWrite: false });
  made.outages.sayError();
  assert.deepEqual(made.lines, []);
  await made.open();
  made.outages.refused("linear", { isWrite: false });
  made.github.isUp = true;
  made.advance(BREAKER_OPEN_MS);
  await made.gh();
  assert.equal(made.lines.at(-1), "GitHub answers again, after 30 seconds; 0 reads waited level=info");
  const silent = new GitHubOutageLines();
  silent.noted("github", { failures: 10, isOpen: true, retryMs: 1 });
  assert.doesNotThrow(() => silent.sayError());
});

test("HEY-503: another service's error, or one with no outage on, leaves GitHub's error to be written", async () => {
  const made = board();
  assert.doesNotThrow(() => made.outages.errorSaid("github"));
  await made.open();
  made.outages.errorSaid("linear");
  made.advance(10 * MINUTE);
  await assert.rejects(made.gh());
  assert.equal(errorsOf(made.lines).length, 1);
});
