import { substituteCodeHost } from "../active.ts";
import { createFakeCodeHost } from "./code-host.ts";
import { fakeRow } from "./code-host-rows.ts";
import { watchedRows, type WatchedCall } from "./watched-rows.test.support.ts";

export type YieldWorld = {
  /** rows carrying the label, with who added it last (`null`: the history cannot be read) */
  labelled?: Record<number, string | null>;
  claimed?: { number: number; files: string[]; }[];
  prs?: { number: number; path: string; closes?: number; }[];
  blockedBy?: number[];
  claimedUnreadable?: boolean;
};

export type YieldSeed = { asker: number; tracker: string; otherRepo: string; bodyOf: (...files: string[]) => string; askerFiles: string };

type RowsWorld = ReturnType<typeof createFakeCodeHost>["rowsWorld"];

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

function seedYieldWorld(rowsWorld: RowsWorld, world: YieldWorld, seed: YieldSeed): void {
  const { asker, tracker, otherRepo } = seed;
  const labelled = world.labelled ?? {};
  const claimed = new Map((world.claimed ?? []).map((row) => [row.number, row]));
  for (const number of new Set([asker, ...Object.keys(labelled).map(Number), ...claimed.keys()])) {
    rowsWorld.rows.set(number, yieldRow(rowsWorld, number, { world, seed, claim: claimed.get(number) }));
  }
  seedLabelEvents(rowsWorld, labelled);
  rowsWorld.rules.otherRepos.set(otherRepo, new Map((world.prs ?? []).map((pr) => [pr.number, { number: pr.number, body: pr.closes === undefined ? "" : `Closes ${tracker}#${pr.closes}\n`, headRefName: `agent/x-${pr.number}`,
    labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-10-10T08:00:00Z", comments: [], files: [pr.path] }])));
}

function seedLabelEvents(rowsWorld: RowsWorld, labelled: NonNullable<YieldWorld["labelled"]>): void {
  for (const [number, actor] of Object.entries(labelled)) {
    rowsWorld.gate.events.set(Number(number), actor === null ? new Error("HTTP 502") : [{ event: "labeled", label: "priority:chairman", actor, at: "2026-10-10T08:00:00Z" }]);
  }
}

function yieldRow(rowsWorld: Parameters<typeof fakeRow>[0], number: number, { world, seed, claim }: { world: YieldWorld; seed: YieldSeed; claim?: { files: string[] } }): ReturnType<typeof fakeRow> {
  const isAsker = number === seed.asker;
  const labels = [...(isAsker ? ["ready"] : []), ...(number in (world.labelled ?? {}) ? ["priority:chairman"] : []), ...(claim === undefined ? [] : ["in-progress"])];
  const body = isAsker ? seed.bodyOf(seed.askerFiles) : claim === undefined ? "" : seed.bodyOf(...claim.files);
  return fakeRow(rowsWorld, number, { title: "A row", labels, body, blockedBy: isAsker ? world.blockedBy ?? [] : [] });
}
