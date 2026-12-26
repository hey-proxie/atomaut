/**
 * The suite's `fetch` stays off the network (`offline-fetch.ts`). The library is read with a fake real `fetch`. The LIVE tests read this worker's own
 * `fetch` and a Node process started from it, because "every test is offline" is a claim about the config and the setup, which no unit test makes.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here calls `gh`, and no `fetch` here leaves the machine
import { test } from "node:test";
import assert from "node:assert/strict";
import { GITHUB_STATUS_URL, githubIncidentOf } from "../work-gate/causes/org-health-github-incident.ts";
import { CALM_GITHUB_STATUS, offlineFetch } from "./offline-fetch.ts";

/** A real `fetch` that records what reached it and answers 204. */
function recorder() {
  const reached: string[] = [];
  const real = (async (input: RequestInfo | URL) => {
    reached.push(String(input instanceof Request ? input.url : input));
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  return { real, reached };
}

test("the calm page reads as clear to the gate", () => {
  assert.equal(githubIncidentOf({ status: 200, body: JSON.stringify(CALM_GITHUB_STATUS) }).state, "clear");
});

test("loopback and data: reach the real fetch, the status page answers calm without it, and anything else is refused as a dropped network", async () => {
  const { real, reached } = recorder();
  const offline = offlineFetch(real);
  for (const url of ["http://127.0.0.1:4747/api/queue", "http://localhost:9/x", "http://[::1]:80/", "data:application/json,{}"]) {
    const response = await offline(url);
    assert.equal(response.status, 204, url);
  }
  const status = await offline(new URL(GITHUB_STATUS_URL));
  assert.deepEqual(await status.json(), CALM_GITHUB_STATUS);
  for (const url of ["https://api.typesafe.ai/v1/systemone", "https://api.github.com/graphql", "http://127.0.0.2/", "https://www.githubstatus.com/history"]) {
    await assert.rejects(offline(url), (error: Error) => error instanceof TypeError && error.message === "fetch failed" && /the network is off in tests/.test((error.cause as Error).message), url);
  }
  await assert.rejects(offline(new Request("https://example.com/a?token=secret")), (error: Error) => (error.cause as Error).message === "the network is off in tests: https://example.com/a",
    "the refusal names where, and never a query string");
  assert.equal(reached.length, 4, "only the four let through reached the real fetch");
});
