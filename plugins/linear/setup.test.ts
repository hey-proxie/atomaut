import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../src/lib/present.ts";
import { linearSource } from "./linear.ts";
import { newTeam, stubLinear } from "./stub.ts";

const sourceOver = (world: ReturnType<typeof stubLinear>) => linearSource({ key: "lin_api_x", fetch: world.fetch });

test("states and labels are read of the team named, with the workspace's labels and without a group", async () => {
  const other = { ...newTeam("OPS"), labels: [{ name: "Ticket mode", isGroup: false }, { name: "Area", isGroup: true }] };
  const world = stubLinear({ teams: [newTeam("NEW"), other] });
  const { setup } = sourceOver(world);
  const states = await setup.states("OPS");
  assert.deepEqual(states.map(({ name }) => name), ["Backlog", "Todo", "In Progress", "Done", "Canceled", "Duplicate"]);
  assert.deepEqual(await setup.labels("OPS"), ["Ticket mode"]);
  assert.deepEqual(world.requests.map(({ variables }) => variables), [{ key: "OPS" }, { id: "team-OPS" }, { id: "team-OPS" }], "the team's id is read once");
  assert.match(world.requests[1].query, /workflowStates\(first: 250, filter: \{ team: \{ id: \{ eq: \$id \} \} \}\)/);
  assert.match(world.requests[2].query, /issueLabels\(first: 250, filter: \{ or: \[\{ team: \{ id: \{ eq: \$id \} \} \}, \{ team: \{ null: true \} \}\] \}\)/);
});

test("a state is made with the type asked and the colour Linear requires, a label by its name, and an epic with no label", async () => {
  const world = stubLinear();
  const { setup } = sourceOver(world);
  await setup.createState("NEW", "Planned", "unstarted");
  await setup.createState("NEW", "Doing", "started");
  await setup.createLabel("NEW", "Ticket mode");
  assert.deepEqual(await setup.createEpic("NEW", { title: "Dependency updates", description: "About them." }), { key: "NEW-1" });
  assert.match(present(world.mutations().at(-1), "the last mutation sent to Linear").variables.input.id, /^[0-9a-f-]{36}$/, "the epic names its own id");
  assert.deepEqual(world.mutations().map(({ query, variables: { input } }) => [/\{ (\w+)\(/.exec(query)?.[1], Object.fromEntries(Object.entries(input).filter(([key]) => key !== "id"))]), [
    ["workflowStateCreate", { teamId: "team-NEW", name: "Planned", type: "unstarted", color: "#e2e2e2" }],
    ["workflowStateCreate", { teamId: "team-NEW", name: "Doing", type: "started", color: "#f2c94c" }],
    ["issueLabelCreate", { teamId: "team-NEW", name: "Ticket mode" }],
    ["issueCreate", { teamId: "team-NEW", title: "Dependency updates", description: "About them." }],
  ]);
});

test("a write Linear refuses, and a team it has none of, are thrown", async () => {
  const { setup } = sourceOver(stubLinear({ refuse: "workflowStateCreate" }));
  await assert.rejects(setup.createState("NEW", "Planned", "unstarted"), /not allowed: workflowStateCreate/);
  await assert.rejects(setup.states("NONE"), /no team with the key NONE/);
});

test("HEY-8: an epic is sought by its exact title among the team's open tickets", async () => {
  const world = stubLinear();
  const { setup } = sourceOver(world);
  assert.equal(await setup.findEpic("NEW", "Dependency updates"), null);
  await setup.createEpic("NEW", { title: "Dependency updates", description: "About them." });
  assert.deepEqual(await setup.findEpic("NEW", "Dependency updates"), { key: "NEW-1" });
  const [asked] = world.requests.slice(-1);
  assert.deepEqual(asked.variables, { id: "team-NEW", title: "Dependency updates" });
  assert.match(asked.query, /filter: \{ team: \{ id: \{ eq: \$id \} \}, title: \{ eq: \$title \}, state: \{ type: \{ nin: \["completed", "canceled", "duplicate"\] \} \} \}/);
});
