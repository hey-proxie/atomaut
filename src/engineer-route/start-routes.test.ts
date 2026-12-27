import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { decisionLogPathFrom } from "../decisions/decision-provider.ts";
import { type Routed } from "../routes/engineer-route-program.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { ROUTE_AHEAD, routesForStarts } from "../wake/release-line-and-seats/tier-and-route-of-rows.ts";
import { spawnClaimer } from "../wake/release-line-and-seats/claim-spawner.ts";
import { type RouteKey } from "../wake/release-line-and-seats/spawn-claimability-and-refusals.types.ts";
import { AUTOCOMPACT_WINDOW_TOKENS, HAIKU_AUTOCOMPACT_WINDOW_TOKENS, HAIKU_MODEL_ID } from "../worker-profile.ts";
import { bodyOf, isOutcomeLine, withTriage } from "./engineer-route-fixture.ts";

/**
 * A row read for a keyed or first-tracker start: the WIDE body for the other tracker's row, the ordinary one otherwise.
 * @param row the row read
 * @param key the tracker key, when the row is another tracker's
 */
const readRowKeyedWide = (row: number, key?: string) => ({ labels: ["ready"], body: key === "agent-org" ? WIDE_BODY : bodyOf(), title: `${key ?? "a11ign"} row ${row}` });
/**
 * A row read that fails for the other tracker's row, and is ordinary for the first tracker's.
 * @param row the row read
 * @param key the tracker key, when the row is another tracker's
 */
const readRowFailingKeyed = (row: number, key?: string) => { if (key === "agent-org") throw new Error("gh down"); return { labels: ["ready"], body: bodyOf(), title: `row ${row}` }; };
/**
 * A row read whose labels name the product for row 20 of the first tracker, and row 21 of `other`.
 * @param row the row read
 * @param key the tracker key, empty for the first tracker
 */
const readRowForAgents = (row: number, key = "") => {
  const isFirst = row === 20 && key === "";
  const isKeyed = row === 21 && key === "other";
  if (!isFirst && !isKeyed) throw new Error(`unexpected read of ${row}#${key}`);
  return { labels: ["ready", isFirst ? "agent:codex/gpt-5.6-luna" : "agent:opencode/local/qwen3-coder-30b"], body: bodyOf() };
};
/**
 * A row read that names an agent product for row 40 only.
 * @param row the row read
 */
const readRowWithAgentLabel = (row: number) => ({ labels: row === 40 ? ["ready", "agent:opencode/local/qwen3-coder-30b"] : ["ready"], body: bodyOf(), title: `row ${row}` });
/** The claim of the first tracker's row 659, or of the keyed one when `key` is given. */
const claimOfRow659 = (key?: string) => ({ row: 659, ...(key === undefined ? {} : { key }), branch: "b", worktree: "w", launchDir: "l" });
/**
 * The claim of a row of the first tracker.
 * @param row the row claimed
 */
const claimOf = (row: number) => ({ row, branch: "b", worktree: "w", launchDir: "l" });

test("routesForStarts: resolves the first ROUTE_AHEAD start orders by row, skips an order that is not a start and a row that cannot be read", async () => {
  const orders = [4, 5, 6, 7, 8].map((n) => ({ causeKey: `engineers/ready-row-unclaimed/${n}` }));
  const read: number[] = [];
  const readRow = (row: number) => { read.push(row); if (row === 5) throw new Error("gh down"); return { labels: ["ready"], body: bodyOf(), title: `row ${row}` }; };
  const directory = temporaryDirectory("engineer-route-wake-");
  const routes = await routesForStarts([{ causeKey: "ceo/org-health/x" }, ...orders], { host: withTriage(), ledgerPath: join(directory, "wake-ledger"), readRow, projectDir: directory });
  assert.deepEqual(read, orders.slice(0, ROUTE_AHEAD).map((o) => Number(o.causeKey.split("/", 3)[2])));
  assert.deepEqual(routes.keys().toArray(), [4, 6], "row 5 could not be read, so it is absent and tierOfRow does what it did");
  assert.equal(routes.get(4)?.route, "sonnet/medium");
});

/**
 * The ids and outcomes `routeEngineer` appended to the decision log beside this ledger, in order.
 * @param directory the temp directory holding the ledger
 */
const routedIdsOf = (directory: string): string[] => {
  const logPath = decisionLogPathFrom(join(directory, "wake-ledger"));
  return readFileSync(logPath, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((entry) => entry.use === "model-routing" && isOutcomeLine(entry)).map((entry) => `${entry.id} ${String(entry.outcome).split(" ").slice(0, 2).join(" ")}`);
};
/** A row whose Region is five files, which the fallback routes Sonnet/high, and one whose Region is two, which it routes Sonnet/medium. */
const WIDE_BODY = bodyOf({ region: ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/e.ts"] });

test("a11ign/agent-org#756: another tracker's start order is routed too -- read from THAT tracker, filed under its keyed ref, logged as row-<key>-<n>", async () => {
  const directory = temporaryDirectory("engineer-route-keyed-");
  const reads: [number, string | undefined][] = [];
  const readRow = (row: number, key?: string) => { reads.push([row, key]); return { labels: ["ready"], body: bodyOf(), title: `row ${row}` }; };
  const routes = await routesForStarts([{ causeKey: "engineers/ready-row-unclaimed/agent-org#756" }], { host: withTriage(), ledgerPath: join(directory, "wake-ledger"), readRow, projectDir: directory });
  assert.deepEqual(reads, [[756, "agent-org"]]);
  assert.deepEqual(routes.keys().toArray(), ["agent-org#756"]);
  assert.equal(routes.get("agent-org#756")?.route, "sonnet/medium");
  assert.deepEqual(routedIdsOf(directory), ["row-agent-org-756 route sonnet/medium"]);
});

test("a11ign/agent-org#756: an a11ign row and an atomaut row of the SAME number are two routes and two ledger ids, and neither takes the other's", async () => {
  const directory = temporaryDirectory("engineer-route-collision-");
  const orders = [{ causeKey: "engineers/ready-row-unclaimed/659" }, { causeKey: "engineers/ready-row-unclaimed/agent-org#659" }];
  const routes = await routesForStarts(orders, { host: withTriage(), ledgerPath: join(directory, "wake-ledger"), readRow: readRowKeyedWide, projectDir: directory });
  assert.deepEqual(routes.keys().toArray(), [659, "agent-org#659"]);
  assert.equal(routes.get(659)?.route, "sonnet/medium", "the first tracker's row keeps its own route");
  assert.equal(routes.get("agent-org#659")?.route, "sonnet/high", "the keyed row took ITS body's route, not the first tracker's");
  assert.deepEqual(routedIdsOf(directory).toSorted(compareCodeUnits), ["row-659 route sonnet/medium", "row-agent-org-659 route sonnet/high"]);

  const claimer = spawnClaimer({ routes, readRow: () => ({ labels: ["ready"], body: bodyOf() }) });
  assert.equal(claimer.tier?.(claimOfRow659("agent-org")), null, "Sonnet/high is the ordinary profile, and it is not the first tracker's Sonnet/medium");
  assert.equal(claimer.tier?.(claimOfRow659())?.effort, "medium");
});

test("a11ign/agent-org#756: a keyed row that cannot be read is absent and takes the ordinary profile; one with no route is not read for the first tracker's label", async () => {
  const directory = temporaryDirectory("engineer-route-keyed-absent-");
  const orders = [{ causeKey: "engineers/ready-row-unclaimed/agent-org#756" }, { causeKey: "engineers/ready-row-unclaimed/8" }];
  const routes = await routesForStarts(orders, { host: withTriage(), ledgerPath: join(directory, "wake-ledger"), readRow: readRowFailingKeyed, projectDir: directory });
  assert.deepEqual(routes.keys().toArray(), [8], "the keyed row is absent, the other is routed");

  const switchPath = join(directory, "on.json");
  writeFileSync(switchPath, '{ "enabled": true }');
  const claimer = spawnClaimer({ routes, switchPath, readRow: () => ({ labels: ["ready", "tier:haiku"], body: bodyOf() }) });
  assert.equal(claimer.tier?.({ row: 756, key: "agent-org", branch: "b", worktree: "w", launchDir: "l" }), null);
  assert.equal(claimer.tier?.({ row: 756, branch: "b", worktree: "w", launchDir: "l" })?.model, HAIKU_MODEL_ID, "the control: the first tracker's row 756 still reads its own label");
});

test("spawnClaimer.tier: a routed row gets its route's profile; a row with no route takes the label-only path it always did", () => {
  const directory = temporaryDirectory("engineer-route-claimer-");
  const switchPath = join(directory, "on.json");
  writeFileSync(switchPath, '{ "enabled": true }');
  const medium = { route: "sonnet/medium", via: "fallback", why: "x", profile: { kind: "claude", model: "sonnet", effort: "medium", why: "x", autocompactWindow: AUTOCOMPACT_WINDOW_TOKENS } } as const;
  const claimer = spawnClaimer({ routes: new Map([[10, medium]]), switchPath, readRow: () => ({ labels: ["ready", "tier:haiku"], body: bodyOf() }) });
  assert.equal(claimer.tier?.(claimOf(10))?.effort, "medium");
  assert.equal(claimer.tier?.(claimOf(11))?.model, HAIKU_MODEL_ID, "the control: with no route the label still decides");
  assert.equal(spawnClaimer({ routes: new Map(), switchPath, readRow: () => ({ labels: ["ready"], body: bodyOf() }) }).tier?.(claimOf(12)), null);
});

test("an agent: label DECIDES BEFORE the route map (PR review, 2026-12-06): a claude cost rung never shadows the product a row names, on the first tracker's row or a keyed one's", () => {
  const rung = { route: "sonnet/high", via: "fallback", why: "x", profile: null } as const;
  const routes = new Map<RouteKey, Routed>([[20, rung], ["other#21", rung]]);
  const claimer = spawnClaimer({ routes, readRow: readRowForAgents });
  const codex = claimer.tier?.({ row: 20, branch: "b", worktree: "w", launchDir: "l" });
  assert.deepEqual([codex?.kind, codex?.model, codex?.effort], ["codex", "gpt-5.6-luna", "high"], "the label names the product; the route sitting in the map for that row is not consulted for it");
  const opencode = claimer.tier?.({ row: 21, key: "other", branch: "b", worktree: "w", launchDir: "l" });
  assert.deepEqual([opencode?.kind, opencode?.model], ["opencode", "local/qwen3-coder-30b"], "a keyed row's agent: label is read from ITS OWN tracker");
});

test("an agent: label beside tier:haiku AND a haiku route is the contradiction a person must resolve (PR review, 2026-12-06): neither Haiku nor any route's profile starts", () => {
  const directory = temporaryDirectory("engineer-route-agent-haiku-");
  const switchPath = join(directory, "on.json");
  writeFileSync(switchPath, '{ "enabled": true }');
  const haikuRung = { route: "haiku/high", via: "override", why: "tier:haiku",
    profile: { kind: "claude", model: HAIKU_MODEL_ID, effort: "high", why: "x", autocompactWindow: HAIKU_AUTOCOMPACT_WINDOW_TOKENS } } as const;
  const claimer = spawnClaimer({ routes: new Map([[30, haikuRung]]), switchPath,
    readRow: () => ({ labels: ["ready", "agent:codex/gpt-5.6-luna", "tier:haiku"], body: bodyOf() }) });
  assert.equal(claimer.tier?.({ row: 30, branch: "b", worktree: "w", launchDir: "l" }), null,
    "agentTierProfile refuses the contradiction and the ordinary profile starts -- the switch is ON and the map holds a Haiku rung, and neither is consulted");
});

test("a row that cannot be read gets the ORDINARY profile even with a Haiku rung in the route map: an unread row is never granted a lowering or another product (review of #2207)", () => {
  const directory = temporaryDirectory("engineer-route-unreadable-");
  const switchPath = join(directory, "on.json");
  writeFileSync(switchPath, '{ "enabled": true }');
  const haikuRung = { route: "haiku/high", via: "override", why: "tier:haiku",
    profile: { kind: "claude", model: HAIKU_MODEL_ID, effort: "high", why: "x", autocompactWindow: HAIKU_AUTOCOMPACT_WINDOW_TOKENS } } as const;
  const routes = new Map([[50, haikuRung]]);
  const claimed = { row: 50, branch: "b", worktree: "w", launchDir: "l" };
  const unreadable = spawnClaimer({ routes, switchPath, readRow: () => { throw new Error("gh: HTTP 502"); } });
  assert.equal(unreadable.tier?.(claimed), null, "the failed read withholds the route's lowering: the ordinary profile, which is what every refused label gives");
  const readable = spawnClaimer({ routes, switchPath, readRow: () => ({ labels: ["ready"], body: bodyOf() }) });
  assert.equal(readable.tier?.(claimed)?.model, HAIKU_MODEL_ID, "the control: the same row, read, takes its route");
});

test("routesForStarts leaves an agent-labelled row OUT of the route map (PR review, 2026-12-06): no provider question is spent on a row that named its product", async () => {
  const directory = temporaryDirectory("engineer-route-agent-unrouted-");
  const routes = await routesForStarts([40, 41].map((n) => ({ causeKey: `engineers/ready-row-unclaimed/${n}` })),
    { host: withTriage(), ledgerPath: join(directory, "wake-ledger"), readRow: readRowWithAgentLabel, projectDir: directory });
  assert.deepEqual(routes.keys().toArray(), [41], "the agent row is absent; the plain row is routed");
  assert.equal(routes.get(41)?.route, "sonnet/medium");
});
