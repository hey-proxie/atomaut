// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";

import type { HealthAnswer } from "../watchdog.types.ts";
import { figures } from "./health-figures.test.support.ts";
import { probeHealth } from "./probe.ts";

test("the probe reads the figures and the snapshot's age from /api/health, and says why when it gets none", async () => {
  const figs = figures();
  const ok = await probeHealth(4747, 1000, { fetchImpl: (async () => Response.json({ boardSnapshotAgeMs: 2500, figures: figs }, { status: 200 })) as typeof fetch });
  assert.deepEqual(ok, { kind: "answered", health: { boardSnapshotAgeMs: 2500, figures: figs } satisfies HealthAnswer });
  const older = await probeHealth(4747, 1000, { fetchImpl: (async () => Response.json({ loop: {} }, { status: 200 })) as typeof fetch });
  assert.deepEqual(older, { kind: "answered", health: { boardSnapshotAgeMs: 0, figures: null } }, "an instance from before the figures answers, with none");
  assert.deepEqual(await probeHealth(4747, 1000, { fetchImpl: (async () => new Response("", { status: 503 })) as typeof fetch }), { kind: "unanswered", why: "it answered 503" });
  for (const status of [401, 403]) {
    assert.deepEqual(await probeHealth(4747, 1000, { fetchImpl: (async () => new Response("", { status })) as typeof fetch }), { kind: "refused", why: `it answered ${status}` }, "a refusal is an answer");
  }
  for (const bad of [{}, { ...figs, runs: { ...figs.runs, startable: "2" } }, { ...figs, fill: null }, { ...figs, uptimeMs: NaN }]) {
    const answer = await probeHealth(4747, 1000, { fetchImpl: (async () => Response.json({ boardSnapshotAgeMs: 0, figures: bad }, { status: 200 })) as typeof fetch });
    assert.deepEqual(answer, { kind: "unanswered", why: "it answered with figures the watchdog cannot read" }, `figures that are not figures are no answer: ${JSON.stringify(bad)}`);
  }
  for (const age of [undefined, "2500", null, -Infinity]) {
    const answer = await probeHealth(4747, 1000, { fetchImpl: (async () => Response.json({ boardSnapshotAgeMs: age, figures: figs }, { status: 200 })) as typeof fetch });
    assert.deepEqual(answer, { kind: "unanswered", why: "it answered figures without a readable snapshot age" }, `figures of no readable age are no answer: ${String(age)}`);
  }
  const refused = (async () => { throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }); }) as typeof fetch;
  assert.deepEqual(await probeHealth(4747, 1000, { fetchImpl: refused }), { kind: "unanswered", why: "ECONNREFUSED" });
  const slow = ((_url: unknown, init?: RequestInit) => new Promise((_done, reject) => { init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)); })) as typeof fetch;
  assert.deepEqual(await probeHealth(4747, 20, { fetchImpl: slow }), { kind: "unanswered", why: "no answer within 0 s" });
});

test("HEY-49: figures whose startableForMs or queued is not a number are not an answer, so they cannot hold back a restart", async () => {
  const figs = figures({ startable: 1, freeSlots: 1 });
  for (const runs of [{ ...figs.runs, startableForMs: "10" }, { ...figs.runs, queued: "1" }]) {
    const probe = await probeHealth(1, 1000, { fetchImpl: (async () => Response.json({ boardSnapshotAgeMs: 0, figures: { ...figs, runs } })) as typeof fetch });
    assert.equal(probe.kind, "unanswered", JSON.stringify(runs));
  }
  const probe = await probeHealth(1, 1000, { fetchImpl: (async () => Response.json({ boardSnapshotAgeMs: 0, figures: { ...figs, runs: { ...figs.runs, startableForMs: null, queued: 1 } } })) as typeof fetch });
  assert.equal(probe.kind, "answered");
  assert.equal(probe.kind === "answered" && "startableForMs" in (probe.health.figures?.runs ?? {}), false, "a null an earlier release wrote reads as left out");
});
