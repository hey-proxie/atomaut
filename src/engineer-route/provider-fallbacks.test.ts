import assert from "node:assert/strict";
import { test } from "node:test";
import { routeEngineer } from "../routes/engineer-route-program.ts";
import { AUTOCOMPACT_WINDOW_TOKENS } from "../worker-profile.ts";
import { JEV, ON, bodyOf, rig, rowOf } from "./engineer-route-fixture.ts";

test("provider ABSENT: the fallback route, the provider asked zero times, no key read", async () => {
  const rigged = rig({ switches: ON });
  const small = await routeEngineer(rowOf(), rigged.deps);
  assert.deepEqual([small.route, small.via, small.profile?.model, small.profile?.effort, small.profile?.autocompactWindow], ["sonnet/medium", "fallback", "sonnet", "medium", AUTOCOMPACT_WINDOW_TOKENS]);
  const big = await routeEngineer(rowOf({ body: bodyOf({ region: ["a", "b", "c", "d"] }) }), rigged.deps);
  assert.deepEqual([big.route, big.via, big.profile], ["sonnet/high", "fallback", null]);
  assert.equal(rigged.calls(), 0);
  assert.deepEqual(rigged.reads, []);
});

/** What a provider-ABSENT route is, recorded from `origin/main` at 5f4b499 BEFORE the criteria became structured (#4752): the route, its profile, and the one log line it wrote. */
const ABSENT_SNAPSHOT = "[{\"region\":[\"src/a.ts\",\"src/a.test.ts\"],\"routed\":{\"route\":\"sonnet/medium\",\"via\":\"fallback\",\"why\":\"no triage provider is declared\",\"profile\":{\"kind\":\"claude\",\"model\":\"sonnet\",\"effort\":\"medium\",\"autocompactWindow\":200000,\"why\":\"a small row with a command Acceptance (a11ign/a11ign#4629): medium effort is enough to build it\"},\"reason\":\"no triage provider is declared\"},\"log\":[{\"use\":\"model-routing\",\"id\":\"row-4999\",\"outcome\":\"route sonnet/medium window 200k via fallback (no triage provider is declared)\",\"reason\":\"no triage provider is declared\",\"at\":1000}],\"calls\":0,\"reads\":[]},{\"region\":[\"src/\"],\"routed\":{\"route\":\"sonnet/high\",\"via\":\"fallback\",\"why\":\"no triage provider is declared\",\"profile\":null,\"reason\":\"no triage provider is declared\"},\"log\":[{\"use\":\"model-routing\",\"id\":\"row-4999\",\"outcome\":\"route sonnet/high window 200k via fallback (no triage provider is declared)\",\"reason\":\"no triage provider is declared\",\"at\":1000}],\"calls\":0,\"reads\":[]},{\"region\":[\"a\",\"b\",\"c\",\"d\"],\"routed\":{\"route\":\"sonnet/high\",\"via\":\"fallback\",\"why\":\"no triage provider is declared\",\"profile\":null,\"reason\":\"no triage provider is declared\"},\"log\":[{\"use\":\"model-routing\",\"id\":\"row-4999\",\"outcome\":\"route sonnet/high window 200k via fallback (no triage provider is declared)\",\"reason\":\"no triage provider is declared\",\"at\":1000}],\"calls\":0,\"reads\":[]}]";

const absentRouteOf = async (region: string[]) => {
  const rigged = rig({ switches: ON });
  const routed = await routeEngineer(rowOf({ body: bodyOf({ region }) }), rigged.deps);
  return { region, routed, log: rigged.log(), calls: rigged.calls(), reads: rigged.reads };
};

test("provider ABSENT: the route, its profile and its log line are byte-for-byte what they were before the criteria were structured (#4752)", async () => {
  const shapes = [["src/a.ts", "src/a.test.ts"], ["src/"], ["a", "b", "c", "d"]];
  const seen = [];
  for (const region of shapes) {
    seen.push(await absentRouteOf(region));
  }
  assert.equal(JSON.stringify(seen), ABSENT_SNAPSHOT);
});

test("provider on but KEY MISSING, USE OFF, REFUSING or TIMING OUT: each takes the fallback and none throws", async () => {
  const keyMissing = rig({ triage: JEV, switches: ON });
  keyMissing.deps.readKey = () => { throw new Error("ENOENT"); };
  const off = rig({ triage: JEV });
  const refusing = rig({ triage: JEV, switches: ON, body: { error: "refused" } });
  const failing = rig({ triage: JEV, switches: ON, throws: true });
  const rigs = Object.entries({ keyMissing, off, refusing, failing });
  for (const [name, rigged] of rigs) {
    const routed = await routeEngineer(rowOf(), rigged.deps);
    assert.deepEqual([routed.route, routed.via], ["sonnet/medium", "fallback"], name);
  }
  assert.equal(off.calls(), 0, "a use that is off asks nobody");
  assert.equal(failing.calls(), 1, "the control: a use that is on DID ask");
});

test("a composed Haiku is still refused by the Haiku switch: switch off gives Sonnet/high and says why; the same row with the switch on gets Haiku", async () => {
  const off = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON, haikuSwitch: '{ "enabled": false }' }).deps);
  assert.deepEqual([off.route, off.profile], ["sonnet/high", null]);
  assert.match(off.why, /switch is off/);
  const composed = await routeEngineer(rowOf(), rig({ triage: JEV, switches: ON }).deps);
  assert.equal(composed.route, "haiku/high");
});
