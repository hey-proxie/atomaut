// @ts-check
/** The checks of a person's writes: filing a ticket, moving its state and relating it to another. */

import { present } from "../../../lib/present.ts";
import type { Blocker } from "../../contracts/tracker-records.types.ts";
import { expect, isObject, isString } from "../suite.ts";
import type { Conditional } from "../suite.types.ts";
import type { Subject } from "../tracker.types.ts";
import { expectMap, needing, optional, throws } from "./conditional-checks.ts";
import { expectTicket } from "./ticket-shape.ts";

/**
 * Contract 1.10's writes (A11-476), and 1.12's removal of a relation (A11-507): a relation `link` made is removed once, a second removal answers that there was none, and `blocks` removed is no longer read back as a
 * blocker. Each is checked only where the source has it. They run after the others, on the tickets the probe names.
 */
export const FILING: Readonly<Record<string, Conditional<Subject>>> = {
  "createTicket files a ticket under its parent, in the parent's team, which read gives back with its title": optional("createTicket", async ({ source, probe }) => {
    const parent = await source.read(probe.known);
    expectTicket(parent, `read(${probe.known})`);
    const filed = await source.createTicket({ title: "Filed by the conformance suite", description: "Filed to check the tracker contract.", priority: "none", parent: probe.known });
    expect(isObject(filed) && isString(filed.key) && isString(filed.url) && isString(filed.team) && isString(filed.label), "createTicket() must resolve { key, url, team, label }");
    expect(filed.team === parent.team, `a ticket filed under ${probe.known} must be filed in its team, ${parent.team}, not ${filed.team}`);
    const read = await source.read(filed.key);
    expectTicket(read, `read(${filed.key})`);
    expect(read.title === "Filed by the conformance suite", `read(${filed.key}) must give back the title it was filed with`);
    expect(await throws(() => source.createTicket({ title: "Never filed", description: "", priority: "none", parent: probe.missing })), `createTicket() must throw for a parent the tracker has none of, ${probe.missing}`);
  }),
  "setState to the state a ticket is in writes nothing, and a state its team lacks is refused": optional("setState", async ({ source, probe }) => {
    const ticket = await source.read(probe.known);
    expectTicket(ticket, `read(${probe.known})`);
    const move = await source.setState(probe.known, ticket.status);
    expect(isObject(move) && move.from === ticket.status && move.to === ticket.status, `setState(${probe.known}, ${ticket.status}) must answer { from: ${ticket.status}, to: ${ticket.status} }`);
    expect(await throws(() => source.setState(probe.known, "No state is named this")), "setState() must throw for a state name the ticket's team has none of");
    expect(await throws(() => source.setState(probe.missing, ticket.status)), `setState() must throw for ${probe.missing}, which the tracker has none of`);
  }),
  "link adds a relation once, and is refused for a key the tracker has none of": needing({
    features: ["link"], seed: "other",
    reason: "the tracker has no link, which is optional (contract 1.10), or the probe names no second ticket",
    run: async ({ source, probe }) => {
      const first = await source.link(probe.known, present(probe.other, "the second ticket named by the probe"), "related");
      const second = await source.link(probe.known, present(probe.other, "the second ticket named by the probe"), "related");
      expect(isObject(first) && first.added === true, `link(${probe.known}, ${probe.other}, "related") must answer added: true the first time`);
      expect(isObject(second) && second.added === false, "the same relation made again must answer added: false and write nothing");
      expect(await throws(() => source.link(probe.known, probe.missing, "related")), `link() must throw for ${probe.missing}, which the tracker has none of`);
    },
  }),
  "link of blocks is read back by blockers as a blocker of the other ticket": needing({
    features: ["link", "blockers"], seed: "other",
    reason: "the tracker has no link or blockers, or the probe names no second ticket",
    run: async ({ source, probe }) => {
      await source.link(probe.known, present(probe.other, "the second ticket named by the probe"), "blocks");
      const blockers = await expectMap(source.blockers([present(probe.other, "the second ticket named by the probe")]), "blockers()");
      const held = blockers.get(present(probe.other, "the second ticket named by the probe"));
      expect(Array.isArray(held) && held.filter((blocker) => blocker.key === probe.known).length === 1, `after link(${probe.known}, ${probe.other}, "blocks"), ${probe.known} must block ${probe.other} exactly once`);
    },
  }),
  "unlink removes a relation link made, once, and is refused for a key the tracker has none of": needing({
    features: ["link", "unlink"], seed: "other",
    reason: "the tracker has no unlink, which is optional (contract 1.12), or the probe names no second ticket",
    run: async ({ source, probe }) => {
      await source.link(probe.known, present(probe.other, "the second ticket named by the probe"), "related");
      const first = await source.unlink(probe.known, present(probe.other, "the second ticket named by the probe"), "related");
      const second = await source.unlink(probe.known, present(probe.other, "the second ticket named by the probe"), "related");
      expect(isObject(first) && first.removed === true, `unlink(${probe.known}, ${probe.other}, "related") must answer removed: true after link made it`);
      expect(isObject(second) && second.removed === false, "a relation already removed must answer removed: false and write nothing");
      expect(await throws(() => source.unlink(probe.known, probe.missing, "related")), `unlink() must throw for ${probe.missing}, which the tracker has none of`);
    },
  }),
  "unlink of blocks is read back by blockers as no longer a blocker": needing({
    features: ["link", "unlink", "blockers"], seed: "other",
    reason: "the tracker has no link, unlink or blockers, or the probe names no second ticket",
    run: async ({ source, probe }) => {
      await source.link(probe.known, present(probe.other, "the second ticket named by the probe"), "blocks");
      await source.unlink(probe.known, present(probe.other, "the second ticket named by the probe"), "blocks");
      const blockers = await expectMap(source.blockers([present(probe.other, "the second ticket named by the probe")]), "blockers()");
      const held = (blockers.get(present(probe.other, "the second ticket named by the probe")) ?? []) as readonly Blocker[];
      expect(held.every((blocker) => blocker.key !== probe.known), `after unlink(${probe.known}, ${probe.other}, "blocks"), ${probe.known} must no longer block ${probe.other}`);
    },
  }),
  "search with closed of no words finds nothing": optional("search", async ({ source }) => {
    const found = await source.search("  ", { closed: true });
    expect(Array.isArray(found) && found.length === 0, "search() of no words must resolve [] with closed: true too");
  }),
};
