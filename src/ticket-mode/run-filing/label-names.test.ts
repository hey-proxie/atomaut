import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { labelNamesSection } from "./label-names.ts";
import type { LabelNamesAsk } from "./label-names.types.ts";

const FAKE = createFakeTracker([fakeTicket("PAR-1", { team: "PAR" })]);
const SETUP = present(FAKE.setup, "the fake tracker's setup");

/** A tracker that reads the parent PAR-1, of team PAR, and whose every team's labels are one name of its own, twice. */
const SOURCE: LabelNamesAsk["source"] = { read: FAKE.read, setup: { ...SETUP, labels: async (team) => [`${team} label`, "Bug", `${team} label`] } };

test("HEY-579: the section lists each of the team's label names once, as plain names", async () => {
  assert.equal(await sectionFor({ team: "REQ" }), "\n## The labels\n\nTeam `REQ` has these labels. Name a label exactly as it is listed here, without its group: `REQ label`, `Bug`.\n");
});

test("HEY-579: the team is the request's, else the parent's, else the one tickets.pick names", async () => {
  assert.match(await sectionFor({ team: "REQ", parent: "PAR-1", pickTeam: "PICK" }), /Team `REQ`/);
  assert.match(await sectionFor({ parent: "PAR-1", pickTeam: "PICK" }), /Team `PAR`/);
  assert.match(await sectionFor({ parent: "PAR-404", pickTeam: "PICK" }), /Team `PICK`/);
  assert.match(await sectionFor({ pickTeam: "PICK" }), /Team `PICK`/);
});

test("HEY-579: with no team, no setup or no labels there is no section, and nothing is logged", async () => {
  const lines: string[] = [];
  const log = (line: string): void => void lines.push(line);
  assert.equal(await sectionFor({ log }), "");
  assert.equal(await sectionFor({ log, team: "REQ", source: { read: FAKE.read } }), "");
  assert.equal(await sectionFor({ log, team: "REQ", source: { read: FAKE.read, setup: { ...SETUP, labels: async () => [] } } }), "");
  assert.deepEqual(lines, []);
});

test("HEY-579: a label read that fails leaves the section out, and is logged in one line", async () => {
  const lines: string[] = [];
  assert.equal(await sectionFor({ team: "REQ", source: { read: FAKE.read, setup: { ...SETUP, labels: failingRead } }, log: (line) => void lines.push(line) }), "");
  assert.deepEqual(lines, ["the new-ticket brief lists no labels: fetch failed"]);
});

/** A label read that the tracker refuses, over two lines. */
async function failingRead(): Promise<never> {
  throw new Error("fetch failed\nat somewhere");
}

/**
 * The section read with nothing known but what `over` says.
 * @param over what the request, the form and the settings name
 */
function sectionFor(over: Partial<LabelNamesAsk>): Promise<string> {
  return labelNamesSection({ source: SOURCE, team: undefined, parent: undefined, pickTeam: null, log: () => undefined, ...over });
}
