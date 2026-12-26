// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the clock and the fetch are injected; nothing is spawned or sent
import { test } from "node:test";
import assert from "node:assert/strict";
import { addCallFigures, CALL_WINDOW_MS, countedFetch, createCallLedger, isNetworkUpSince, per100, serviceOfUrl, isFailedStatus, totalOf } from "./call-outcomes.ts";
import type { FailedCall } from "./call-outcomes.types.ts";

test("failures per 100 calls is rounded to one decimal place, and 0 when there were no calls", () => {
  assert.deepEqual([per100(0, 0), per100(1, 3), per100(3, 200), per100(5, 5)], [0, 33.3, 1.5, 100]);
});

test("a ledger counts each service's calls and failures over the last hour only", () => {
  let clock = 5 * CALL_WINDOW_MS;
  const ledger = createCallLedger(() => clock);
  for (let call = 0; call < 199; call++) ledger.record("linear", false);
  ledger.record("linear", true);
  ledger.record("github", true);
  assert.deepEqual(ledger.figures(), { linear: { calls: 200, failures: 1, failuresPer100: 0.5 }, github: { calls: 1, failures: 1, failuresPer100: 100 }, herdr: { calls: 0, failures: 0, failuresPer100: 0 } });
  clock += CALL_WINDOW_MS + 120_000;
  assert.deepEqual(ledger.figures().linear, { calls: 0, failures: 0, failuresPer100: 0 }, "past the hour, they are out");
});

test("a request to api.github.com is GitHub's, and any other address is neither: the tracker's calls are counted by its own fetch", () => {
  assert.deepEqual([serviceOfUrl("https://api.linear.app/graphql"), serviceOfUrl(new URL("https://api.github.com/repos")), serviceOfUrl(new Request("https://api.github.com/graphql")), serviceOfUrl("https://hooks.slack.com/x"), serviceOfUrl("not a url")],
    [null, "github", "github", null, null]);
});

test("a 429 and a 5xx are the service failing the call, and a 404 or a 401 is it answering", () => {
  assert.deepEqual([200, 404, 401, 429, 500, 502].map(isFailedStatus), [false, false, false, true, true, true]);
});

test("a fetch counted as the tracker counts every request, as failed when it throws or answers 5xx, passes the answer or the throw on unchanged, and counts no other address", async () => {
  const ledger = createCallLedger(() => 1_000);
  const answers = [new Response("ok", { status: 200 }), new Response("busy", { status: 503 }), "reset"] as const;
  let made = 0;
  const counted = countedFetch((async () => {
    const answer = answers[made++]!;
    if (answer === "reset") throw new TypeError("fetch failed");
    return answer;
  }) as typeof fetch, ledger, "linear");
  const first = await counted("https://api.linear.app/graphql");
  assert.equal(first.status, 200);
  const second = await counted("https://api.linear.app/graphql");
  assert.equal(second.status, 503);
  await assert.rejects(counted("https://api.linear.app/graphql"), /fetch failed/);
  assert.deepEqual(ledger.figures().linear, { calls: 3, failures: 2, failuresPer100: 66.7 });
  const elsewhere = countedFetch((async () => new Response("", { status: 500 })) as typeof fetch, ledger);
  await elsewhere("https://example.org/x");
  assert.equal(ledger.figures().linear.calls, 3, "a fetch not counted as the tracker counts no address but GitHub's API");
  const byAddress = countedFetch((async () => new Response("", { status: 200 })) as typeof fetch, ledger);
  await byAddress("https://api.linear.app/graphql");
  assert.equal(ledger.figures().linear.calls, 3, "core reads no tracker's address: only the tracker's own fetch counts its calls");
});

test("two threads' figures are added and the failures per 100 are worked out from the sums, not averaged", () => {
  const board = { linear: { calls: 100, failures: 0, failuresPer100: 0 }, github: { calls: 0, failures: 0, failuresPer100: 0 }, herdr: { calls: 0, failures: 0, failuresPer100: 0 } };
  const page = { linear: { calls: 100, failures: 4, failuresPer100: 4 }, github: { calls: 50, failures: 5, failuresPer100: 10 }, herdr: { calls: 0, failures: 0, failuresPer100: 0 } };
  assert.deepEqual(addCallFigures(board, page), { linear: { calls: 200, failures: 4, failuresPer100: 2 }, github: { calls: 50, failures: 5, failuresPer100: 10 }, herdr: { calls: 0, failures: 0, failuresPer100: 0 } });
});

test("A11-399: the ledger says when each service's last good and last failed call were, within the hour", () => {
  let clock = 5 * CALL_WINDOW_MS;
  const ledger = createCallLedger(() => clock);
  assert.deepEqual(ledger.lastCalls("linear"), { ok: undefined, failed: undefined });
  const start = clock;
  ledger.record("linear", true);
  clock += 1_000;
  ledger.record("linear", false);
  clock += 1_000;
  ledger.record("github", true);
  assert.deepEqual(ledger.lastCalls("linear"), { ok: start + 1_000, failed: start });
  assert.deepEqual(ledger.lastCalls("github"), { ok: undefined, failed: start + 2_000 });
  clock += CALL_WINDOW_MS;
  assert.deepEqual(ledger.lastCalls("linear"), { ok: undefined, failed: undefined }, "past the hour they are out");
});

test("A11-399: the network is up since a crash only when a call succeeded after it and neither service's latest call failed", () => {
  let clock = 10 * CALL_WINDOW_MS;
  const ledger = createCallLedger(() => clock);
  const crashedAt = clock;
  const recordCall = (service: "linear" | "github", { failed: didFail }: FailedCall): void => {
    clock += 1;
    ledger.record(service, didFail);
  };
  assert.equal(isNetworkUpSince(ledger, crashedAt), false, "no call at all");
  ledger.record("linear", false);
  assert.equal(isNetworkUpSince(ledger, crashedAt), false, "a good call at the moment of the crash is not after it");
  recordCall("linear", { failed: false });
  assert.equal(isNetworkUpSince(ledger, crashedAt), true, "a good Linear call, and GitHub not called");
  recordCall("github", { failed: true });
  assert.equal(isNetworkUpSince(ledger, crashedAt), false, "GitHub's latest call failed");
  recordCall("github", { failed: false });
  assert.equal(isNetworkUpSince(ledger, crashedAt), true, "and answers again");
  recordCall("linear", { failed: true });
  assert.equal(isNetworkUpSince(ledger, crashedAt), false, "Linear's latest call failed");
  clock += CALL_WINDOW_MS;
  assert.equal(isNetworkUpSince(ledger, crashedAt), false, "calls of an hour ago are no evidence");
});

test("A11-436: a run that crashed on herdr not answering is not started again while herdr's latest call still fails, though Linear answers", () => {
  let clock = 10 * CALL_WINDOW_MS;
  const ledger = createCallLedger(() => clock);
  const crashedAt = clock;
  clock += 1;
  ledger.record("linear", false);
  ledger.record("herdr", true);
  assert.equal(isNetworkUpSince(ledger, crashedAt), false, "herdr's latest call failed");
  clock += 1;
  ledger.record("herdr", false);
  assert.equal(isNetworkUpSince(ledger, crashedAt), true, "and herdr answers again");
});

test("A11-436: every service's calls are one failure figure, the failures per 100 worked out from the sums", () => {
  const figures = { linear: { calls: 300, failures: 3, failuresPer100: 1 }, github: { calls: 100, failures: 0, failuresPer100: 0 }, herdr: { calls: 600, failures: 2, failuresPer100: 0.3 } };
  assert.deepEqual(totalOf(figures), { calls: 1_000, failures: 5, failuresPer100: 0.5 });
  assert.deepEqual(totalOf({ ...figures, linear: { calls: 0, failures: 0, failuresPer100: 0 }, github: { calls: 0, failures: 0, failuresPer100: 0 }, herdr: { calls: 0, failures: 0, failuresPer100: 0 } }),
    { calls: 0, failures: 0, failuresPer100: 0 }, "no calls is no failure");
});
