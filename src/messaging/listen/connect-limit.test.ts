import assert from "node:assert/strict";
import { getDefaultAutoSelectFamilyAttemptTimeout, setDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
import { test } from "node:test";

import { CONNECT_ATTEMPT_MS } from "../../checkout/fresh-fetch.ts";
import { main } from "./listen-program.ts";

test("the listener's `main` gives each address of a host the time `freshFetch` gives it", async () => {
  setDefaultAutoSelectFamilyAttemptTimeout(250);
  await main({ env: {}, home: "/nonexistent", root: "/nonexistent", out: () => {}, err: () => {} });
  assert.equal(getDefaultAutoSelectFamilyAttemptTimeout(), CONNECT_ATTEMPT_MS);
});
