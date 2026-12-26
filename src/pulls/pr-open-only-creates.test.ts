// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` the test writes (`A11Y_GH_REAL`), and `defaultGh` against the fake code host; no real `gh` starts and nothing reaches the network or any account's config.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PR_OPEN_ENV } from "./pr-open.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { Ask, HostCheck } from "./pr-open-only-creates.types.ts";

test("#4397: `defaultGh` (pr:open's own child) asks the code host for the one variable the wrapper reads, on the child alone", async () => {
  const { defaultGh } = await import("./pr-open.ts");
  const asked = recordedAsks();
  withPrOpenUnset(() => {
    defaultGh(["pr", "create"]);
    assert.equal(asked.length, 1);
    assert.deepEqual(asked[0].args, ["pr", "create"]);
    assert.equal(asked[0].request.env[PR_OPEN_ENV], "1");
    assert.equal(asked[0].request.inherit, true);
    assert.equal(process.env[PR_OPEN_ENV], undefined, "the variable is on the child only, so the row's Acceptance command never inherits it");
  });
});

/** Points the code host at one that records each `defaultGh` ask, and returns the list the asks go into. */
function recordedAsks(): Ask[] {
  const asked: Ask[] = [];
  const base = createFakeCodeHost();
  substituteCodeHost({ ...base, rows: { ...base.rows!, runnerWith: (request: any) => (commandArguments: readonly string[]) => { asked.push({ request, args: commandArguments }); return ""; } } });
  return asked;
}

function withPrOpenUnset(check: HostCheck): void {
  const before = process.env[PR_OPEN_ENV];
  try {
    delete process.env[PR_OPEN_ENV];
    check();
  } finally {
    if (before !== undefined) process.env[PR_OPEN_ENV] = before;
    forgetActivation();
  }
}
