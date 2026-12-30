/** The `dependency epic` row and the repair that creates it. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Runnable } from "../../../src/install/doctor/doctor-repair.types.ts";
import { present } from "../../../src/lib/present.ts";
import { fakePluginRepairs } from "../../../src/plugins/fakes/repairs.ts";
import { trackerRows } from "../checks.ts";
import type { TrackerPreflight } from "../checks.types.ts";
import { doctorChecks } from "../index.ts";
import { newTeam, stubLinear } from "../stub.ts";
import { dependenciesWith, emptyTeam, preflightOf, SETTINGS } from "./tracker-rows.test.support.ts";

test("HEY-8: an epic the tracker has no ticket for fails and is replaced; one that cannot be read is left alone", async () => {
  const { fake } = emptyTeam();
  const repairs = fakePluginRepairs({ host: { tickets: { dependencyEpic: "OLD-1" } } });
  const epicRow = async (preflight: TrackerPreflight) => {
    const rowsOf = await trackerRows({}, { ...dependenciesWith(), repairs, dependencyEpic: "OLD-1" }, preflight);
    return rowsOf[2];
  };
  const unread = await epicRow({ ...preflightOf(fake), readTicket: () => Promise.reject(new Error("fetch failed")) });
  assert.deepEqual([unread.ok, unread.detail, unread.repair], [false, "whether the tracker has tickets.dependencyEpic OLD-1 is unknown: it could not be read: fetch failed", undefined]);
  const gone = await epicRow(preflightOf(fake));
  assert.deepEqual([gone.ok, gone.detail], [false, "tickets.dependencyEpic is OLD-1, which the tracker has no ticket for, so the board files no ticket of its own"]);
  const goneRun = await (gone.repair as Runnable).run();
  assert.equal(goneRun.ok, true);
  assert.deepEqual(repairs.record.edits, [[{ path: ["tickets", "dependencyEpic"], value: "FAKE-1" }]]);
});

test("HEY-8: an epic set since the row was read is left, and no second one is made", async () => {
  const { fake } = emptyTeam();
  const repairs = fakePluginRepairs({ host: { tickets: { dependencyEpic: "ENG-9" } } });
  const rowsFound = await trackerRows({}, { ...dependenciesWith(), repairs }, preflightOf(fake));
  const row = rowsFound[2];
  assert.deepEqual(await (row.repair as Runnable).run(), { ok: true, line: "tickets.dependencyEpic changed since the row was read, so nothing was created" });
  assert.deepEqual([fake.created, repairs.record.edits], [[], []]);
});

test("HEY-8: an epic made but not written is named, so a person can write it", async () => {
  const { fake } = emptyTeam();
  const writing = fakePluginRepairs();
  const repairs = { ...writing, editHostFile: (edits: Parameters<typeof writing.editHostFile>[0]) => {
    if (edits({}).length > 0) throw new Error("EACCES");
    return null;
  } };
  const rowsFound = await trackerRows({}, { ...dependenciesWith(), repairs }, preflightOf(fake));
  const row = rowsFound[2];
  assert.deepEqual(await (row.repair as Runnable).run(), { ok: false, line: "the epic is FAKE-1, but tickets.dependencyEpic could not be written (EACCES): set it to FAKE-1" });
});

test("HEY-8: a team that has the dependency epic already, as after another machine's repair, gets its key written and no second epic", async () => {
  const world = stubLinear({ teams: [newTeam("NEW")] });
  const first = fakePluginRepairs({ host: {} });
  const rowOf = async (repairs: ReturnType<typeof fakePluginRepairs>) => {
    const checks = await doctorChecks(SETTINGS, { ...dependenciesWith(), fetch: world.fetch, repairs });
    return present(checks.find(({ name }) => name === "dependency epic"), "the dependency epic doctor check");
  };
  const firstRow = await rowOf(first);
  await (firstRow.repair as Runnable).run();
  const second = fakePluginRepairs({ host: {} });
  const secondRow = await rowOf(second);
  const reused = await (secondRow.repair as Runnable).run();
  assert.equal(reused.line.startsWith('team NEW has the epic "Dependency updates" already, NEW-1'), true, reused.line);
  assert.deepEqual(world.tickets.map(({ identifier }) => identifier), ["NEW-1"]);
  assert.deepEqual(second.record.edits.at(-1), [{ path: ["tickets", "dependencyEpic"], value: "NEW-1" }]);
});
