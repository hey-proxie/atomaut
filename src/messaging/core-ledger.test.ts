// @ts-check
import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { present } from "../lib/present.ts";
import { harness, MINUTE, request, scratch, START } from "./core-fixture.ts";
import { asWritten, createLedger, describeError, readLedgerLines, redact } from "./ledger/ledger.ts";

describe("every attempt is one ledger line (done-when 4)", () => {
  test("sent, deferred, digested and failed each write exactly one, with every design field present", async () => {
    const run = harness({ config: { rate: { burst: 2, hourlyCap: 3 } } });
    run.provider.failNext(new Error("boom"));
    await run.tick([request(601), request(602), request(603)]);
    run.clock.advance(5 * MINUTE);
    await run.tick([request(601), request(603)]);
    run.clock.advance(MINUTE);
    await run.tick([request(604)]);
    const lines = run.lines();
    assert.deepEqual(lines.map((line) => line.status), ["failed", "sent", "deferred", "sent", "sent", "digested"]);
    for (const line of lines) {
      for (const field of ["ts", "key", "provider", "status", "providerMessageId", "error"]) assert.ok(Object.hasOwn(asWritten(line), field), `${field} is on every line`);
      assert.equal(line.provider, "fake");
    }
    assert.equal(lines[1].providerMessageId, "fake-1", "a sent line carries the provider's messageRef");
    assert.equal(asWritten(lines[0]).providerMessageId, null);
  });

  test("a failed send is retried on the next tick, because it never counted as sent", async () => {
    const run = harness();
    run.provider.failNext(new Error("network down"));
    const [failed] = await run.tick([request(701)]);
    assert.equal(failed.action, "failed");
    run.clock.advance(MINUTE);
    const [retried] = await run.tick([request(701)]);
    assert.equal(retried.action, "sent");
    assert.equal(run.provider.sent.length, 1);
  });
});

describe("every attempt is one ledger line (done-when 4)", () => {
  test("a provider that returns no messageRef is a failure the core records, not a send", async () => {
    const run = harness();
    run.provider.send = (async () => JSON.parse('{ "silent": false }'));
    const [decision] = await run.tick([request(702)]);
    assert.equal(decision.action, "failed");
    assert.match(String(run.lines()[0].error), /no messageRef/);
  });

  test("a redacted error carries no token-shaped string, even through a cause chain", async () => {
    const run = harness();
    const token = `123456789:${"AAH".concat("x".repeat(32))}`;
    const cause = new Error(`getaddrinfo ENOTFOUND while fetching https://api.example.test/bot${token}/sendMessage`);
    run.provider.failNext(new Error("fetch failed", { cause }));
    await run.tick([request(801)]);
    const [line] = run.lines();
    assert.equal(line.status, "failed");
    assert.ok(present(line.error, "the recorded error").length > 0 && /fetch failed/.test(String(line.error)), "the error is recorded, only its secret is not");
    assert.equal(present(line.error, "the recorded error").includes(token), false);
    assert.equal(/\d{6,}:[A-Za-z0-9_-]{20,}/.test(String(line.error)), false);
    assert.match(String(line.error), /bot<redacted>/);
    assert.equal(readFileSync(run.path, "utf8").includes(token), false, "nor anywhere else in the file");
  });

  test("describeError redacts on its own, so the boundary in `append` is a second layer and not the only one", () => {
    const token = `555555555:${"Z".repeat(35)}`;
    const described = describeError(new Error("fetch failed", { cause: new Error(`GET /bot${token}/getUpdates`) }));
    assert.equal(described.includes(token), false);
    assert.match(described, /fetch failed <- Error: GET \/bot<redacted>\/getUpdates/, "the chain survives, only the secret goes");
  });

  test("describeError names the codes of an `AggregateError` with an empty message, and no token", () => {
    const token = `555555555:${"Z".repeat(35)}`;
    const coded = (message: string, code: string) => Object.assign(new Error(message), { code });
    const aggregate = new AggregateError([coded(`GET /bot${token}/getUpdates`, "ETIMEDOUT"), coded("b", "ENETUNREACH")], "emptied below");
    Object.assign(aggregate, { code: "EAGGREGATE", message: "" });
    const described = describeError(new TypeError("fetch failed", { cause: aggregate }));
    assert.equal(described, "TypeError: fetch failed <- AggregateError:  [EAGGREGATE, ETIMEDOUT, ENETUNREACH]");
    assert.equal(describeError(new AggregateError(["refused", null], "all failed")), "AggregateError: all failed", "what is held may be no error");
    assert.equal(describeError(coded("reset", "ECONNRESET")), "Error: reset [ECONNRESET]");
    assert.equal(describeError(new DOMException("stopped", "AbortError")), "AbortError: stopped", "a code that is a number says nothing the name does not");
  });

  test("the ledger redacts at its own boundary, so a caller that forgot is still covered", () => {
    const ledger = createLedger({ path: join(scratch, "boundary.jsonl"), now: () => START });
    const line = ledger.append({ key: "k", status: "failed", error: `Bearer ${"a".repeat(30)}` });
    assert.equal(/a{30}/.test(String(line.error)), false);
    assert.equal(/a{30}/.test(readFileSync(ledger.path, "utf8")), false);
  });

  test("redact removes each token shape and leaves ordinary text alone (positive control for the check above)", () => {
    const shapes = {
      telegram: `987654321:${"A".repeat(35)}`,
      "telegram url": `/bot987654321:${"B".repeat(35)}/getUpdates`,
      github: `ghp_${"c".repeat(36)}`,
      "github fine-grained": `github_pat_${"d".repeat(40)}`,
      slack: `xoxb-${"1".repeat(12)}-${"e".repeat(12)}`,
      jwt: `eyJ${"f".repeat(12)}.${"g".repeat(12)}.${"h".repeat(12)}`,
      assignment: `password=hunter22`,
      "long opaque": "k".repeat(40),
    };
    for (const [name, secret] of Object.entries(shapes)) {
      const out = redact(`call failed: ${secret} (retry)`);
      assert.equal(out.includes(secret.replace(/^password=/, "").replace(/^\/bot/, "")), false, `${name} survived: ${out}`);
    }
    assert.equal(redact("ECONNRESET talking to api.example.test"), "ECONNRESET talking to api.example.test");
    assert.equal(redact(["call failed: DB_PW", "D=made-up-value"].join("")), "call failed: DB_PWD=<redacted>");
  });

  test("a malformed event is recorded and does not stop the well-formed ones behind it", async () => {
    const run = harness();
    const decisions = await run.tick([{ key: "request:bad", kind: "nonsense" }, request(901)]);
    assert.deepEqual(decisions.map((decision) => decision.action), ["invalid", "sent"]);
    assert.equal(run.lines()[0].status, "invalid");
    assert.match(String(run.lines()[0].error), /event\.kind/);
  });
});

describe("a ledger the core cannot read", () => {
  test("a line that is not JSON stops the core and names the line, rather than being skipped (a skipped line could send twice)", async () => {
    const run = harness();
    await run.tick([request(1001)]);
    appendFileSync(run.path, "{not json\n");
    assert.throws(() => run.restart(), /line 2 is not JSON/);
  });

  test("a ledger that does not exist yet is an empty history, not an error", () => {
    assert.deepEqual(readLedgerLines(join(scratch, "never-written.jsonl")), []);
  });
});
