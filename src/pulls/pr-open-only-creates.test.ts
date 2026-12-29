import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../lib/present.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { PR_OPEN_ENV } from "./pr-open.ts";
import type { Ask, HostCheck } from "./pr-open-only-creates.types.ts";

test("#4397: `defaultGh` (pr:open's own child) asks the code host for the one variable the wrapper reads, on the child alone", async () => {
  const { defaultGh } = await import("./pr-open.ts");
  const asked = recordedAsks();
  withPrOpenUnset(() => {
    defaultGh(["pr", "create"]);
    assert.equal(asked.length, 1);
    assert.deepEqual(asked[0].args, ["pr", "create"]);
    const request = present(asked[0].request, "the policy of the ask");
    assert.equal(request.env?.[PR_OPEN_ENV], "1");
    assert.equal(request.inherit, true);
    assert.equal(process.env[PR_OPEN_ENV], undefined, "the variable is on the child only, so the row's Acceptance command never inherits it");
  });
});

/** Points the code host at one that records each `defaultGh` ask, and returns the list the asks go into. */
function recordedAsks(): Ask[] {
  const asked: Ask[] = [];
  const base = createFakeCodeHost();
  substituteCodeHost({ ...base, rows: { ...base.rows, runnerWith: (request) => (commandArguments: readonly string[]) => { asked.push({ request, args: commandArguments }); return ""; } } });
  return asked;
}

function withPrOpenUnset(check: HostCheck): void {
  const before = process.env[PR_OPEN_ENV];
  try {
    Reflect.deleteProperty(process.env, PR_OPEN_ENV);
    check();
  } finally {
    if (before !== undefined) process.env[PR_OPEN_ENV] = before;
    forgetActivation();
  }
}
