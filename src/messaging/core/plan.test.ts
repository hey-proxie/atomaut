import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { START } from "../core-fixture.ts";
import { resolveConfig } from "./config.ts";
import { planNotification } from "./plan.ts";

describe("the planner and the composers", () => {
  const config = resolveConfig();
  const event = { key: "k", kind: "request", severity: "info", firstSeenAt: START, text: "t", links: [], resolved: false, state: "", actions: [] };

  test("planNotification is pure: the same inputs give the same plan and touch nothing", () => {
    const first = planNotification(event, undefined, { nowMs: START, config });
    assert.deepEqual(first, { action: "send", kind: "first", audience: "ask" }, "a request is an ask (a11ign/a11ign#4742)");
    assert.deepEqual(planNotification(event, undefined, { nowMs: START, config }), first);
  });
});
