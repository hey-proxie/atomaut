import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { GUARD_DECISIONS, routeCostEvents, routeCostReading, ROUTE_COSTLIER_THAN_FALLBACK, routeEngineer, type Route } from "../routes/engineer-route-program.ts";
import { JEV, ON, isOutcomeLine, reply, rig, rowOf } from "./engineer-route-fixture.ts";
import type { CostlierReading, OutcomeLineInput } from "./route-cost-guard.types.ts";

/**
 * One outcome line as `routeEngineer` writes it for a provider route: `route <provider> window <label> via jev (...) [fallback would be <fallback>]`.
 * @param line the row's number, the route the provider picked and the route the fallback would have taken, or `null`
 * @param line.n the row's number
 * @param line.provider the route the provider picked
 * @param line.fallback the route the fallback would have taken, or `null`
 */
const outcomeLine = ({ n, provider, fallback }: OutcomeLineInput) =>
  ({ use: "model-routing", id: `row-${n}`, outcome: `route ${provider} window 200k via jev (the provider answered: x)${fallback === null ? "" : ` [fallback would be ${fallback}]`}`, at: n });
const run = (n: number, provider: Route, fallback: Route | null) => Array.from({ length: n }, (_, i) => outcomeLine({ n: i, provider, fallback }));

/**
 * One row routed under the costlier provider and the cheaper one: the costlier is the Haiku route, and both are written to the log.
 * @param rowNumber the row's number
 * @param even the rig whose provider costs what the fallback would have
 * @param cheap the rig whose provider costs less
 */
async function routeBoth(rowNumber: number, even: ReturnType<typeof rig>, cheap: ReturnType<typeof rig>): Promise<void> {
  const evenRouted = await routeEngineer(rowOf({ number: rowNumber }), even.deps);
  assert.equal(evenRouted.route, "haiku/high");
  await routeEngineer(rowOf({ number: rowNumber }), cheap.deps);
}

const withReason = (n: number) => ({ use: "model-routing", id: `row-${n}`, outcome: "route sonnet/high window 400k (Region of 12 files; the provider raised it) via jev (the provider answered: x) [fallback would be sonnet/medium]", at: n });
const before = (n: number) => ({ use: "model-routing", id: `row-${n}`, outcome: "route sonnet/high via jev (the provider answered: x) [fallback would be sonnet/medium]", at: n });

test("routeCostReading reads a line with the window's reason in parentheses, and one written before the window was logged", () => {
  for (const line of [withReason, before]) {
    const reading = routeCostReading(Array.from({ length: 20 }, (_, i) => line(i)));
    assert.deepEqual(reading, { kind: "read", compared: 20, providerMean: 3, fallbackMean: 2, costlier: true });
  }
});

test("routeCostReading: the provider's last 20 routes against the fallback's -- costlier only when the MEAN is strictly above, and never before 20 comparisons", () => {
  assert.equal(GUARD_DECISIONS, 20);
  const dear = routeCostReading(run(20, "sonnet/high", "sonnet/medium"));
  assert.deepEqual(dear, { kind: "read", compared: 20, providerMean: 3, fallbackMean: 2, costlier: true });
  assert.equal((routeCostReading(run(20, "sonnet/medium", "sonnet/medium")) as CostlierReading).costlier, false, "equal is not costlier");
  assert.equal((routeCostReading(run(20, "haiku/high", "sonnet/medium")) as CostlierReading).costlier, false, "cheaper is not costlier");
  assert.deepEqual(routeCostReading(run(19, "sonnet/high", "sonnet/medium")), { kind: "too-few", compared: 19 }, "the control: one short of 20 says nothing");
  const mixed = [...run(10, "sonnet/high", "sonnet/medium"), ...run(10, "haiku/high", "sonnet/medium")].map((entry, i) => ({ ...entry, id: `row-${i}` }));
  assert.equal((routeCostReading(mixed) as CostlierReading).costlier, false);
});

test("routeCostReading: only the LAST 20 comparisons count, and a line with no fallback named, another use or another via is not a comparison", () => {
  const recovered = [...run(30, "sonnet/high", "sonnet/medium"), ...run(20, "sonnet/medium", "sonnet/medium").map((entry, i) => ({ ...entry, id: `row-${100 + i}`, at: 100 + i }))];
  assert.equal((routeCostReading(recovered) as CostlierReading).costlier, false);
  assert.equal((routeCostReading(recovered.slice(0, 30)) as CostlierReading).costlier, true, "the control: only the dear ones");
  assert.deepEqual(routeCostReading(run(20, "sonnet/high", null)), { kind: "too-few", compared: 0 });
  const foreign = run(20, "sonnet/high", "sonnet/medium").map((entry) => ({ ...entry, use: "wake-triage" }));
  assert.deepEqual(routeCostReading(foreign), { kind: "too-few", compared: 0 });
  const fallbackVia = run(20, "sonnet/high", "sonnet/medium").map((entry) => ({ ...entry, outcome: entry.outcome.replace("via jev", "via fallback") }));
  assert.deepEqual(routeCostReading(fallbackVia), { kind: "too-few", compared: 0 }, "a fallback route is the fallback: nothing to compare");
  assert.deepEqual(routeCostReading(["not json", null, 7]), { kind: "too-few", compared: 0 });
});

test("routeCostEvents: one ledger event per UTC day when costlier, none otherwise", () => {
  const dear = routeCostReading(run(20, "sonnet/high", "sonnet/medium"));
  const at = Date.parse("2026-10-10T09:00:00Z");
  assert.deepEqual(routeCostEvents(dear, at), [{ classKey: ROUTE_COSTLIER_THAN_FALLBACK, ref: "model-routing-vs-fallback@2026-10-10" }]);
  assert.deepEqual(routeCostEvents(dear, at + 60_000), routeCostEvents(dear, at), "the same day is the same ref, which `recordFailures` skips");
  assert.notDeepEqual(routeCostEvents(dear, at + 24 * 3_600_000), routeCostEvents(dear, at));
  const equalReading = routeCostReading(run(20, "sonnet/medium", "sonnet/medium"));
  assert.deepEqual(routeCostEvents(equalReading, at), []);
  const shortReading = routeCostReading(run(3, "sonnet/high", "sonnet/medium"));
  assert.deepEqual(routeCostEvents(shortReading, at), []);
});

test("#4764 DONE-WHEN 1: the guard FIRES on a fixture -- twenty provider routes at Sonnet/high where the fallback would have said Sonnet/medium raise one ledger incident, and the nineteenth does not", async () => {
  const dear = rig({ triage: JEV, switches: ON, body: reply({ debugging: "yes" }) });
  const ledger = join(dirname(dear.logPath), "failure-ledger");
  for (let n = 1; n <= GUARD_DECISIONS - 1; n++) await routeEngineer(rowOf({ number: n }), dear.deps);
  assert.equal(existsSync(ledger), false, "nineteen routes: too few to say anything");
  const twentieth = await routeEngineer(rowOf({ number: 20 }), dear.deps);
  assert.deepEqual([twentieth.route, twentieth.via], ["sonnet/high", "jev"]);
  assert.deepEqual(readFileSync(ledger, "utf8").trim().split("\n").map((line) => line.split("\t").filter((_, i) => i !== 1)), [[ROUTE_COSTLIER_THAN_FALLBACK, "model-routing-vs-fallback@1970-01-01"]]);
  await routeEngineer(rowOf({ number: 21 }), dear.deps);
  assert.equal(readFileSync(ledger, "utf8").trim().split("\n").length, 1, "a standing regression is one line a day, not one per route");
  const outcomes = dear.log().filter(isOutcomeLine).map((entry) => entry.outcome as string);
  assert.ok(outcomes.length === 21 && outcomes.every((o) => o.endsWith("[fallback would be sonnet/medium]")), outcomes[0]);
});

test("the guard's control: twenty provider routes that cost what the fallback would have, or less, raise nothing -- and an unreadable log is reported, never thrown", async () => {
  const even = rig({ triage: JEV, switches: ON, body: reply({ mechanical: "no", subsystems: "no", score: 3 }) });
  const cheap = rig({ triage: JEV, switches: ON });
  for (let rowNumber = 1; rowNumber <= GUARD_DECISIONS + 1; rowNumber++) await routeBoth(rowNumber, even, cheap);
  const evenLedger = join(dirname(even.logPath), "failure-ledger");
  const cheapLedger = join(dirname(cheap.logPath), "failure-ledger");
  assert.equal(existsSync(evenLedger), false);
  assert.equal(existsSync(cheapLedger), false);
  const said: string[] = [];
  const broken = rig({ triage: JEV, switches: ON });
  broken.deps.read = ((path: string, encoding: BufferEncoding) => { if (path === broken.logPath) throw new Error("EIO"); return readFileSync(path, encoding); }) as never;
  broken.deps.diagnostic = (line: string) => { said.push(line); };
  const routed = await routeEngineer(rowOf(), broken.deps);
  assert.equal(routed.via, "jev");
  assert.ok(said.some((line) => /route-cost guard could not read the decision log \(EIO\)/.test(line)), said.join("|"));
});
