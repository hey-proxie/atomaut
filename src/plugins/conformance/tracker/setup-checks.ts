// @ts-check
/** The checks of a tracker's setup: what it creates for a team is read back. */

import { present } from "../../../lib/present.ts";
import type { Ticket } from "../../contracts/tracker-records.types.ts";
import { expect } from "../suite.ts";
import type { Conditional } from "../suite.types.ts";
import type { Subject } from "../tracker.types.ts";
import type { SetupCheckRun } from "./setup.types.ts";
import { expectTicket } from "./ticket-shape.ts";

/** A name no tracker holds yet for `what` a check creates. */
const newName = (what: string): string => `Conformance ${what} ${Date.now().toString(36)}`;

/** A check of contract 1.14's setup, which `run`s against the team the probe names and writes to it. */
const setupCheck = (run: SetupCheckRun): Conditional<Subject> => ({
  applies: ({ source, probe }) => source.setup !== undefined && probe.team !== undefined,
  reason: "the tracker has no setup, which is optional (contract 1.14), or the probe names no team",
  run: ({ source, probe }) => run(present(source.setup, "the setup of the tracker"), present(probe.team, "the team named by the probe"), source),
});

/** Contract 1.14's setup (HEY-8): a state, a label and an epic it created are read back. */
export const SETUP: Readonly<Record<string, Conditional<Subject>>> = {
  "setup.createState makes a state that setup.states reads back with its type": setupCheck(async (setup, team) => {
    const name = newName("state");
    await setup.createState(team, name, "unstarted");
    const states = await setup.states(team);
    expect(states.some((state) => state.name === name && state.type === "unstarted"), `states(${team}) must list ${name} as unstarted once it is created`);
  }),
  "setup.createLabel makes a label that setup.labels reads back": setupCheck(async (setup, team) => {
    const name = newName("label");
    await setup.createLabel(team, name);
    const labels = await setup.labels(team);
    expect(labels.includes(name),`labels(${team}) must list ${name} once it is created`);
  }),
  "setup.createEpic makes a ticket that read gives back by its key, with its title and no label": setupCheck(async (setup, team, source) => {
    const title = newName("epic");
    const { key } = await setup.createEpic(team, { title, description: "Made by the tracker contract suite." });
    const read = await source.read(key);
    expectTicket(read, `read(${key}) after createEpic`);
    expect((read as Ticket).title === title, `read(${key}) must give the epic's title`);
    expect(((read as Ticket).labels ?? []).length === 0, `${key} must carry no label, so the board never picks it`);
  }),
  "setup.findEpic gives the key of an open epic of the title, and null for a title the team has none of": setupCheck(async (setup, team) => {
    const title = newName("sought epic");
    expect((await setup.findEpic(team, title)) === null, `findEpic(${team}) must be null for a title no ticket has`);
    const { key } = await setup.createEpic(team, { title, description: "Made by the tracker contract suite." });
    const found = await setup.findEpic(team, title);
    expect(found?.key === key,`findEpic(${team}) must give ${key}, the epic just created with that title`);
  }),
};
