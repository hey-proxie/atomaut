/**
 * The suite's `fetch` stays off the network (`offline-fetch.ts`). The library is read with a fake real `fetch`. The LIVE tests read this worker's own
 * `fetch` and a Node process started from it, because "every test is offline" is a claim about the config and the setup, which no unit test makes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { offlineFetch } from "./offline-fetch.ts";

/** A real `fetch` that records what reached it and answers 204. */
function recorder() {
  const reached: string[] = [];
  const real = (async (input: RequestInfo | URL) => {
    reached.push(String(input instanceof Request ? input.url : input));
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  return { real, reached };
}

test("loopback and data: reach the real fetch, and anything else is refused as a dropped network", async () => {
  const { real, reached } = recorder();
  const offline = offlineFetch(real);
  for (const url of ["http://127.0.0.1:4747/api/queue", "http://localhost:9/x", "http://[::1]:80/", "data:application/json,{}"]) {
    const response = await offline(url);
    assert.equal(response.status, 204, url);
  }
  for (const url of ["https://api.typesafe.ai/v1/systemone", "https://api.github.com/graphql", "http://127.0.0.2/", "https://www.githubstatus.com/history"]) {
    await assert.rejects(offline(url), (error: Error) => error instanceof TypeError && error.message === "fetch failed" && /the network is off in tests/.test((error.cause as Error).message), url);
  }
  await assert.rejects(offline(new Request("https://example.com/a?token=secret")), (error: Error) => (error.cause as Error).message === "the network is off in tests: https://example.com/a",
    "the refusal names where, and never a query string");
  assert.equal(reached.length, 4, "only the four let through reached the real fetch");
});
