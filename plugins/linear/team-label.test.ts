import assert from "node:assert/strict";
import { test } from "node:test";

import { fakeLabels, label } from "./fake-labels.test.support.ts";
import { teamLabelId } from "./team-label.ts";

const TEAM = { id: "team-a11", key: "A11" };
const HELD = [
  label("goal", "Goal", { isGroup: true }),
  label("team-group", "Kind", { team: "team-a11", isGroup: true }),
  label("speed", "Speed", { parent: "Goal" }),
  label("area-speed", "Speed", { parent: "Area" }),
  label("mode", "Ticket mode", { parent: "Goal" }),
  label("slash", "CI/CD"),
  label("goal-slash", "Build/Test", { parent: "Goal" }),
  label("elsewhere", "Ops only", { team: "team-ops" }),
  label("both-workspace", "Both"),
  label("both-team", "Both", { team: "team-a11" }),
];

/** The id the look-up finds for each of `texts`, over the held labels. */
const found = (...texts: string[]) => Promise.all(texts.map((text) => teamLabelId(fakeLabels(HELD), { text, team: TEAM })));

test("HEY-579: a label named by its group, with › or /, is found in that group, and two groups with a label of one name each find their own", async () => {
  assert.deepEqual(await found("Goal › Ticket mode", "Goal/Ticket mode", "Goal›Ticket mode"), ["mode", "mode", "mode"]);
  assert.deepEqual(await found("Goal › Speed", "Area › Speed", "Area/Speed"), ["speed", "area-speed", "area-speed"]);
});

test("HEY-579: a plain name finds a label inside a group, and a group that does not match falls back to the plain name", async () => {
  assert.deepEqual(await found("Ticket mode", "Speed", "Nope › Ticket mode"), ["mode", "speed", "mode"]);
});

test("HEY-579: a name that holds a slash is found whole, by itself and under its group", async () => {
  assert.deepEqual(await found("CI/CD", "Goal › Build/Test", "Build/Test"), ["slash", "goal-slash", "goal-slash"]);
});

test("HEY-579: the team's own label comes before the workspace's; a group, another team's label and an empty part find nothing", async () => {
  assert.deepEqual(await found("Both"), ["both-team"]);
  assert.deepEqual(await found("Goal", "Kind", "Ops only", "Nope", "› Ticket mode", "Goal ›", "speed"), [null, null, null, null, null, null, null]);
});

test("HEY-579: a label read that fails is thrown, not answered as a missing label", async () => {
  await assert.rejects(teamLabelId({ query: async () => { throw new Error("fetch failed"); } }, { text: "Speed", team: TEAM }), /fetch failed/);
});
