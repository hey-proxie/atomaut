/** The `ticket label` row and its repairs. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Runnable } from "../../../src/install/doctor/doctor-repair.types.ts";
import { fakePluginRepairs } from "../../../src/plugins/fakes/repairs.ts";
import { trackerRows } from "../checks.ts";
import { dependenciesWith, emptyTeam, KEY, labelLinear, labelRow, preflightOf, refused } from "./tracker-rows.test.support.ts";

test("A11-500: the ticket label row fails when ticketLabel is unset or names a label the team lacks, naming the team's labels, and passes when the team has it", async () => {
  const linear = labelLinear({ groups: ["Area"], workspace: ["Bug"] });
  const unset = await labelRow({}, { fetch: linear.fetch });
  assert.deepEqual([unset.ok, unset.detail], [false, "tickets.providers.tracker.ticketLabel is not set, so `file_ticket` refuses every ticket: team FAKE's labels are Ticket mode, Bug"],
    "each name once, and no group, which no ticket is given");
  assert.equal(unset.fix, "set tickets.providers.tracker.ticketLabel to the label tickets are filed with");
  assert.equal(linear.asked[0].key, KEY, "Linear is asked with the block's key, which no row prints");
  assert.equal(JSON.stringify(unset).includes(KEY), false);
  const lacking = await labelRow({ ticketLabel: "Agent" }, { fetch: labelLinear().fetch, repairs: fakePluginRepairs() });
  assert.deepEqual([lacking.ok, lacking.detail], [false, "tickets.providers.tracker.ticketLabel is Agent, which team FAKE lacks, so `file_ticket` refuses every ticket: team FAKE's labels are Ticket mode, Bug"]);
  assert.equal((lacking.repair as Runnable).says, 'create the label "Agent" in Linear team FAKE', "the label that is set is made: the setting is not rewritten (HEY-8)");
  const held = await labelRow({ ticketLabel: "Ticket mode" }, { fetch: labelLinear().fetch });
  assert.deepEqual([held.ok, held.detail, held.repair], [true, "Ticket mode, which team FAKE has", undefined]);
  const picked = labelLinear({ teams: [{ id: "t9", key: "OPS" }] });
  const pickedRow = await labelRow({ ticketLabel: "Ticket mode" }, { fetch: picked.fetch, pick: { team: "OPS" } });
  assert.equal(pickedRow.detail, "Ticket mode, which team OPS has");
  assert.deepEqual(picked.asked.map(({ variables }) => variables), [{ key: "OPS" }, { id: "t9", after: null }], "the team tickets.pick names, and that team's labels");
});

test("A11-500: an unset ticket label is repaired as Ticket mode only when the team has a label of that name, through the host-file writer", async () => {
  const host = { tickets: { providers: { tracker: { provider: "linear" } } } };
  const repairs = fakePluginRepairs({ host });
  const unset = await labelRow({}, { fetch: labelLinear().fetch, repairs });
  const repair = unset.repair as Runnable;
  assert.equal(repair.says, "write tickets.providers.tracker.ticketLabel as Ticket mode");
  assert.deepEqual(await repair.run(), { ok: true, line: "wrote tickets.providers.tracker.ticketLabel as Ticket mode, and the old host file is kept at /host.json.before-repair-test" });
  assert.deepEqual(repairs.record.edits, [[{ path: ["tickets", "providers", "tracker", "ticketLabel"], value: "Ticket mode" }]]);
  const withoutRepairs = await labelRow({}, { fetch: labelLinear().fetch });
  assert.equal(withoutRepairs.repair, undefined, "deps that give no repairs build none");
  const other = await labelRow({}, { fetch: labelLinear({ labels: ["Bug", "ticket mode"] }).fetch, repairs });
  assert.deepEqual([other.ok, other.repair], [false, undefined], "a label like Ticket mode in another case: which label tickets are filed with is a choice no command knows");
  assert.match(other.detail, /team FAKE's labels are Bug, ticket mode$/);
  for (const [labels, workspace] of [[["Ticket mode"], ["Ticket mode"]], [["Ticket mode", "ticket mode"], []], [["Ticket mode", " Ticket Mode "], []]]) {
    const two = await labelRow({}, { fetch: labelLinear({ labels, workspace }).fetch, repairs });
    assert.deepEqual([two.ok, two.repair], [false, undefined], `${JSON.stringify([...labels, ...workspace])} leave a choice of label`);
  }
  const labelled = await labelRow({}, { fetch: labelLinear({ labels: ["Ticket mode"], workspace: ["Ticket mode"] }).fetch });
  assert.match(labelled.detail, /team FAKE's labels are Ticket mode$/, "the row names each label once");
  const since = fakePluginRepairs({ host: { tickets: { providers: { tracker: { provider: "linear", ticketLabel: "Agent" } } } } });
  const sinceRow = await labelRow({}, { fetch: labelLinear().fetch, repairs: since });
  const late = sinceRow.repair as Runnable;
  assert.deepEqual([await late.run(), since.record.edits], [{ ok: true, line: "tickets.providers.tracker.ticketLabel is set already, so nothing was written" }, []], "a label set since the row was read is left");
  const blocklessRow = await labelRow({}, { fetch: labelLinear().fetch, repairs: fakePluginRepairs({ host: { tickets: {} } }) });
  const blockless = blocklessRow.repair as Runnable;
  assert.deepEqual(await blockless.run(), { ok: false, line: "the host file has no tracker block that names its provider to put the label in: run `atomaut onboard`, which writes it" });
});

test("A11-500: labels that cannot be read leave the ticket label row failed and unrepaired, saying why", async () => {
  const repairs = fakePluginRepairs({ host: { tickets: { providers: { tracker: { provider: "linear" } } } } });
  const unset = await labelRow({}, { fetch: refused, repairs });
  assert.deepEqual([unset.ok, unset.detail, unset.repair], [false, "tickets.providers.tracker.ticketLabel is not set, so `file_ticket` refuses every ticket, and the team's labels could not be read: fetch failed", undefined]);
  const set = await labelRow({ ticketLabel: "Ticket mode" }, { fetch: refused });
  assert.deepEqual([set.ok, set.detail], [false, "tickets.providers.tracker.ticketLabel is Ticket mode, and whether the team a ticket is filed in has it is unknown: its labels could not be read: fetch failed"]);
  const keyless = await labelRow({ ticketLabel: "Ticket mode" }, { ...dependenciesWith({ key: null }), fetch: labelLinear().fetch });
  assert.equal(keyless.ok, false, "no key, no labels read");
  const many = await labelRow({}, { fetch: labelLinear({ teams: [{ id: "a", key: "A" }, { id: "b", key: "B" }] }).fetch, repairs });
  assert.match(many.detail, /tickets\.pick names no team, and the workspace has more than one team/);
  assert.equal(many.repair, undefined);
});

test("HEY-8: a host file with nowhere to write the label gets no label created", async () => {
  const { fake } = emptyTeam();
  const repairs = fakePluginRepairs({ host: { tickets: {} } });
  const [, row] = await trackerRows({}, { ...dependenciesWith(), repairs }, preflightOf(fake));
  const result = await (row.repair as Runnable).run();
  assert.deepEqual([result.ok, result.line.startsWith("the host file has no tracker block that names its provider")], [false, true], result.line);
  assert.deepEqual(fake.created, []);
});
