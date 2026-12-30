import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { HOUR, iso, messenger, MINUTE, NOW } from "../incidents-fixture.ts";
import { ciPermissionEvents } from "./ci-permission.ts";

/**
 * A failed CI run, concluded at the given minute, with the annotation messages it carries.
 * @param name the workflow the run belongs to
 * @param concluded the minute the run concluded
 * @param messages the annotation messages it carries
 */
const ciRun = (name: string, concluded: number, messages: string[]) => ({
  name, status: "completed", conclusion: "failure", html_url: `https://example.test/${name}/${concluded}`,
  created_at: iso(concluded - 5 * MINUTE), updated_at: iso(concluded), annotations: messages.map((message) => ({ message })),
});

describe("CI permission failures (done-when 5)", () => {
  const REFUSED = ["Resource not accessible by integration"];

  test("a run whose annotation reads `Resource not accessible` produces the event, dated from the first such run", () => {
    const [event] = ciPermissionEvents([ciRun("pr-labels", NOW, REFUSED), ciRun("pr-labels", NOW - 50 * MINUTE, REFUSED), ciRun("pr-labels", NOW - 2 * HOUR, [])], NOW);
    assert.equal(event.key, "incident:ci-permission");
    assert.equal(event.resolved, false);
    assert.match(String(event.text), /pr-labels/);
    assert.equal(event.firstSeenAt, NOW - 50 * MINUTE);
  });

  test("a failing run with some OTHER annotation does NOT", () => {
    const [event] = ciPermissionEvents([ciRun("gate", NOW, ["Process completed with exit code 1."])], NOW);
    assert.equal(event.resolved, true);
  });

  test("a workflow that has been fixed stops counting while a still-broken one keeps the incident open", () => {
    const runs = [ciRun("fixed", NOW, []), ciRun("fixed", NOW - HOUR, REFUSED), ciRun("broken", NOW - 10 * MINUTE, REFUSED)];
    const [event] = ciPermissionEvents(runs, NOW);
    assert.equal(event.resolved, false);
    assert.match(String(event.text), /broken/);
    assert.doesNotMatch(String(event.text), /fixed/);
  });

  test("no completed runs at all is no event: nothing to say and nothing to clear", () => {
    assert.deepEqual(ciPermissionEvents([{ name: "gate", status: "in_progress", created_at: iso(NOW), updated_at: iso(NOW) }], NOW), []);
  });

  test("held down 30 minutes by the core, and cleared once", async () => {
    const runs = [ciRun("pr-labels", NOW, REFUSED)];
    const run = messenger();
    run.set(NOW + 29 * MINUTE);
    await run.tick(ciPermissionEvents(runs, NOW + 29 * MINUTE));
    assert.equal(run.provider.sent.length, 0);
    run.set(NOW + 31 * MINUTE);
    await run.tick(ciPermissionEvents(runs, NOW + 31 * MINUTE));
    run.set(NOW + 50 * MINUTE);
    const fixed = ciPermissionEvents([ciRun("pr-labels", NOW + 45 * MINUTE, []), ...runs], NOW + 50 * MINUTE);
    await run.tick(fixed);
    await run.tick(fixed);
    assert.equal(run.provider.sent.length, 2);
  });
});
