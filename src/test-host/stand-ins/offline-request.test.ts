/**
 * The suite's `node:http` and `node:https` stay off the network (`offline-request.ts`), read with a fake real `request`. The LIVE claim, that a run's own requests are refused, is in `offline-fetch.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import type { RequestOptions } from "node:http";
import { test } from "node:test";

import { hasFeatures } from "../../plugins/has-features.ts";
import { offlineRequest } from "./offline-request.ts";
import type { AnyRequest, Request } from "./offline-request.types.ts";

const noop = (): void => {};

/** The arguments a fake real `request` is reached with by one `call` of the offline one. */
function reachedBy(...call: unknown[]): unknown[] {
  let reached: unknown[] = [];
  const real = ((...arguments_: unknown[]) => { reached = arguments_; }) as unknown as Request;
  (offlineRequest(real) as AnyRequest)(...call);
  return reached;
}

/** What the lookup in `options` says of a host. */
function lookedUp(options: RequestOptions): Promise<Error | null> {
  assert.ok(hasFeatures(options, "lookup"));
  return new Promise((done) => { options.lookup("any", {}, (error) => done(error)); });
}

test("loopback, a socket path and a caller's own lookup reach the real request as given", () => {
  for (const call of [["http://127.0.0.1:4747/x"], ["http://[::1]:80/"], [new URL("http://localhost:9/")], [{ port: 9 }], [{ host: "127.0.0.1" }], [{ socketPath: "/s", host: "api.linear.app" }], ["http://linear.test/", { lookup: noop }]]) {
    assert.deepEqual(reachedBy(...call), call);
  }
});

test("any other host is asked with a lookup that fails as a host with no network does, the callback kept", async () => {
  const callback = noop;
  const [url, options, kept] = reachedBy("https://api.linear.app/graphql", { method: "POST" }, callback) as [URL, RequestOptions, unknown];
  assert.equal(url.href, "https://api.linear.app/graphql");
  assert.equal(options.method, "POST");
  assert.equal(kept, callback);
  const failure = await lookedUp(options);
  assert.equal(failure?.message, "the network is off in tests: api.linear.app");
  const [, without, after] = reachedBy("https://example.com/", callback) as [URL, RequestOptions, unknown];
  assert.ok(without.lookup !== undefined && after === callback);
});

test("options alone are refused too, and an address is renamed, since it is connected to without a lookup", async () => {
  const [options] = reachedBy({ hostname: "192.0.2.1", path: "/" }) as [RequestOptions];
  assert.equal(options.hostname, "offline.invalid");
  const failure = await lookedUp(options);
  assert.equal(failure?.message, "the network is off in tests: 192.0.2.1");
  const [named] = reachedBy({ host: "example.com" }) as [RequestOptions];
  assert.equal(named.host, "example.com");
  assert.ok(named.lookup !== undefined, "a host named only by `host` is refused too");
});

test("an address given as a URL is judged by its own host, which Node connects to before an `options.host`", () => {
  const loopback = ["http://127.0.0.1:9/", { host: "other.test" }];
  assert.deepEqual(reachedBy(...loopback), loopback);
  const [, options] = reachedBy("https://api.linear.app/", { host: "localhost" }) as [URL, RequestOptions];
  assert.ok(options.lookup !== undefined, "refused");
});
