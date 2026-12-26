import { substituteCodeHost } from "../../active.ts";
import { createFakeCodeHost } from "../code-host.ts";
import { fakeRow } from "../code-host-rows.ts";
import { watchedRows } from "../watched-rows.test.support.ts";
import type { WatchedCall } from "../watched-rows.types.ts";
import type { YieldRowInput, YieldSeed, YieldWorld } from "./yield-world.types.ts";
import type { FakeRowsWorld } from "../code-host-rows.ts";

export type { YieldWorld } from "./yield-world.types.ts";

export function holdYieldWorld(world: YieldWorld, seed: YieldSeed): WatchedCall[] {
  const host = createFakeCodeHost();
  const rowsWorld = host.rowsWorld;
  rowsWorld.repo = seed.tracker;
  seedYieldWorld(rowsWorld, world, seed);
  if (world.claimedUnreadable) rowsWorld.failures.set("readClaimedRows", new Error("HTTP 502"));
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  return watched.calls;
}

function seedYieldWorld(rowsWorld: FakeRowsWorld, world: YieldWorld, seed: YieldSeed): void {
  const { asker, tracker, otherRepo } = seed;
  const labelled = world.labelled ?? {};
  const claimed = new Map((world.claimed ?? []).map((row) => [row.number, row]));
  const numbers = new Set([asker, ...Object.keys(labelled).map(Number), ...claimed.keys()]);
  for (const number of numbers) {
    rowsWorld.rows.set(number, yieldRow(rowsWorld, number, { world, seed, claim: claimed.get(number) }));
  }
  seedLabelEvents(rowsWorld, labelled);
  rowsWorld.rules.otherRepos.set(otherRepo, new Map((world.prs ?? []).map((pr) => [pr.number, { number: pr.number, body: pr.closes === undefined ? "" : `Closes ${tracker}#${pr.closes}\n`, headRefName: `agent/x-${pr.number}`,
    labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-10-10T08:00:00Z", comments: [], files: [pr.path] }])));
}

function seedLabelEvents(rowsWorld: FakeRowsWorld, labelled: NonNullable<YieldWorld["labelled"]>): void {
  for (const [number, actor] of Object.entries(labelled)) {
    rowsWorld.gate.events.set(Number(number), actor === null ? new Error("HTTP 502") : [{ event: "labeled", label: "priority:chairman", actor, at: "2026-10-10T08:00:00Z" }]);
  }
}

function yieldRow(rowsWorld: Parameters<typeof fakeRow>[0], number: number, { world, seed, claim }: YieldRowInput): ReturnType<typeof fakeRow> {
  const isAsker = number === seed.asker;
  const labels = [...(isAsker ? ["ready"] : []), ...(Object.hasOwn(world.labelled ?? {}, number) ? ["priority:chairman"] : []), ...(claim === undefined ? [] : ["in-progress"])];
  const body = isAsker ? seed.bodyOf(seed.askerFiles) : (claim === undefined ? "" : seed.bodyOf(...claim.files));
  return fakeRow(rowsWorld, number, { title: "A row", labels, body, blockedBy: isAsker ? world.blockedBy ?? [] : [] });
}
