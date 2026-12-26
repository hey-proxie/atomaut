import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { forgetActivation } from "../../plugins/active.ts";
import { renderBudget, render, apiBudget, ghHeaders } from "../../queue/queue-table.ts";
import { blankComments } from "../../lib/blank-comments.ts";
import { HOST_OK, NOW, tableWorld } from "./queue-table-fixture.ts";
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git

afterEach(() => forgetActivation());

/** What `apiBudget` is handed as its `run`: the fake code host acts on its own state, so a read that reached it would be a read that bypassed the code host. */
const NO_RUN = (): string => {
  throw new Error("the fake code host acts on its own state: no run is made");
};

test("#790 renderBudget names an EXHAUSTED pool as exhausted, not as a small number", () => {
  const out = renderBudget({
    core: { remaining: 2887, limit: 5000, used: 2113, resetInMinutes: 16, resource: null, resetAt: null },
    graphql: { remaining: 0, limit: 5000, used: 5000, resetInMinutes: 15, resource: null, resetAt: null },
  }, 11);
  assert.match(out, /graphql 5000 used, 0 remaining of 5000/);
  assert.match(out, /GRAPHQL IS EXHAUSTED/,
    "0 of 5000 in a row of numbers reads as a number; it needs its own line");
  assert.match(out, /gh pr list.*fail/, "and it must say what stops working, not only that a pool is empty");
  assert.match(out, /SHARED across every session/);
  assert.ok(!/CORE IS EXHAUSTED/.test(out), "the healthy pool must not be reported as exhausted");
});

test("#790 a pool that could not be READ is UNREADABLE, never zero", () => {
  const out = renderBudget({ core: null, graphql: { remaining: 400, limit: 5000, used: 4600, resetInMinutes: 9, resource: null, resetAt: null } }, 3);
  assert.match(out, /core UNREADABLE/,
    "'I could not ask' and 'nothing is left' are the two states this line exists to keep apart");
  assert.ok(!/CORE IS EXHAUSTED/.test(out));
});

test("#790 under 10% warns without claiming exhaustion", () => {
  const out = renderBudget({
    core: { remaining: 400, limit: 5000, used: 4600, resetInMinutes: 9, resource: null, resetAt: null },
    graphql: { remaining: 5000, limit: 5000, used: 0, resetInMinutes: 59, resource: null, resetAt: null },
  }, 7);
  assert.match(out, /core under 10%/);
  assert.ok(!/EXHAUSTED/.test(out), "400 left is not none left");
});

test("#790 both pools unreadable says so once, and still reports what the table spent", () => {
  assert.match(renderBudget(null, 14), /could not read either pool.*spent 14/);
});

test("the budget line NAMES each quantity -- `used` and `remaining` beside their numbers, never a bare fraction", () => {
  const pool = { remaining: 4961, limit: 5000, used: 39, resetInMinutes: 54, resource: null, resetAt: null };
  const out = renderBudget({ core: pool, graphql: pool }, 19);
  assert.match(out, /core 39 used, 4961 remaining of 5000/);
  assert.doesNotMatch(out, /core 4961\/5000/,
    "the fraction that was misread must not be reconstructible from this line");
  assert.match(out, /resets in 54m/,
    "and the reset says `resets in`, or `(54m)` reads as 54 minutes of budget left");
});

test("MUTATION: the words are not decoration -- swapping used and remaining changes what the line says", () => {
  const out = renderBudget(
    { core: { remaining: 39, limit: 5000, used: 4961, resetInMinutes: 3, resource: null, resetAt: null }, graphql: null }, 19);
  assert.match(out, /core 4961 used, 39 remaining of 5000/);
  assert.match(out, /under 10%/, "and 39 of 5000 remaining must still raise its own line");
});

test("#1405 apiBudget is what the code host reads of the two pools, and null when it reads neither -- never a zero", () => {
  const world = tableWorld();
  const reading = {
    core: { remaining: 4000, limit: 5000, used: 1000, resetInMinutes: null, resource: null, resetAt: null },
    graphql: { remaining: 0, limit: 5000, used: 5000, resetInMinutes: null, resource: null, resetAt: null },
  };
  world.tail.queue.budget = reading;
  assert.deepEqual(apiBudget({ run: NO_RUN }), reading, "0 remaining is an answer: the outage this line exists to report");
  world.tail.queue.budget = { ...reading, graphql: null };
  assert.equal(apiBudget({ run: NO_RUN })?.graphql, null, "a pool that could not be read is UNREADABLE");
  assert.equal(apiBudget({ run: NO_RUN })?.core?.remaining, 4000, "the positive control: the readable pool beside it is still read");
  world.tail.queue.budget = null;
  assert.equal(apiBudget({ run: NO_RUN }), null);
});

test("#1405 apiBudget with no run is REFUSED by name -- a defaulted run is two live gh calls", () => {
  assert.throws(() => apiBudget(), /apiBudget: no run given/);
  assert.throws(() => apiBudget({}), /apiBudget: no run given/);
});

test("#1405 render() draws the budget it is HANDED, and says it could not read one when handed none", () => {
  const base = { trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK, branchCensus: null, budget: null };
  const pool = { remaining: 4961, limit: 5000, used: 39, resetInMinutes: 54, resource: null, resetAt: null };
  assert.match(render({ ...base, budget: { core: pool, graphql: pool }, spent: 7 }).text,
    /core 39 used, 4961 remaining of 5000.*this table spent 7/);
  assert.match(render(base).text, /api budget: could not read either pool \(this table spent 0 call/);
});

test("#1405 wiring: collect() reads the budget LAST through the live runner, and render() reads none", () => {
  const source = readFileSync(new URL("../../queue/queue-table.ts", import.meta.url), "utf8");
  const body = (name: string) => {
    const start = source.indexOf(`function ${name}(`);
    assert.ok(start !== -1, `function ${name} is in the script`);
    return blankComments(source.slice(start, source.indexOf("\n}\n", start)));
  };
  assert.match(body("collect"), /return \{ \.\.\.data, budget: apiBudget\(\{ run: ghHeaders \}\), spent: ghCallsMade\(\) \};/);
  assert.doesNotMatch(`${body("render")}${body("withBudget")}`, /apiBudget\(|ghCallsMade\(|ghHeaders|execFileSync/,
    "drawing a table reads no budget");
  assert.equal(typeof ghHeaders, "function");
});
