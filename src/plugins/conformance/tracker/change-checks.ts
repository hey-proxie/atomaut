// @ts-check
/** The checks of the optional writes the board makes to a ticket it works: completion, text, blockers, claims and comments. */

import { present } from "../../../lib/present.ts";
import type { TicketSource } from "../../contracts/tracker.types.ts";
import type { Blocker } from "../../contracts/tracker-records.types.ts";
import type { Offering } from "../../has-features.types.ts";
import { expect, isObject, isString } from "../suite.ts";
import type { Conditional } from "../suite.types.ts";
import type { Subject, TrackerProbe } from "../tracker.types.ts";
import { expectMap, needing, optional, throws } from "./conditional-checks.ts";
import { expectTicket } from "./ticket-shape.ts";

/**
 * The claimant the tracker names for the known ticket, read in the same answer as the missing one.
 * @param source the tracker under test
 * @param probe the keys the checks use
 */
async function claimantOf(source: Offering<TicketSource, "claims">, probe: TrackerProbe): Promise<unknown> {
  const claims = await expectMap(source.claims([probe.known, probe.missing]), "claims()");
  return claims.get(probe.known);
}

/**
 * The optional checks that change a ticket the probe names. They run after the read checks, in this order.
 */
export const CHANGE_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "undoAutomaticCompletion answers who completed the ticket, moves back only the integration's completion, and is refused for a key the tracker has none of": optional("undoAutomaticCompletion", async ({ source, probe }) => {
    const undone = await source.undoAutomaticCompletion(probe.known, "undone by the conformance suite");
    expect(isObject(undone) && ["integration", "person", "unknown", "none"].includes(String(undone.by)), "undoAutomaticCompletion() must resolve { reopened, by, note }, by one of integration, person, unknown or none");
    expect(undone.reopened === null || undone.by === "integration", "only a completion by the integration is moved back: reopened is null for every other");
    expect(undone.note === null || isString(undone.note), "the note is text or null");
    const refused = await throws(() => source.undoAutomaticCompletion(probe.missing, "undone by the conformance suite"));
    expect(refused, `undoAutomaticCompletion() must throw for ${probe.missing}, which the tracker has none of`);
  }),
  "updateTicketText writes the fields it is given and no others": optional("updateTicketText", async ({ source, probe }) => {
    const before = await source.read(probe.known);
    expectTicket(before, `read(${probe.known})`);
    await source.updateTicketText(probe.known, { title: `${before.title} (edited)` });
    const after = await source.read(probe.known);
    expectTicket(after, `read(${probe.known})`);
    expect(after.title === `${before.title} (edited)`, "updateTicketText({ title }) must change the title");
    expect(after.description === before.description, "updateTicketText({ title }) must leave the description as it was");
  }),
  "addBlockers records a relation once, and again without error": needing({
    features: ["addBlockers", "blockers"], seed: "other",
    reason: "the tracker has no addBlockers or blockers, or the probe names no second ticket",
    run: async ({ source, probe }) => {
      await source.addBlockers(probe.known, [present(probe.other, "the second ticket named by the probe")]);
      await source.addBlockers(probe.known, [present(probe.other, "the second ticket named by the probe")]);
      const blockers = await expectMap(source.blockers([probe.known]), "blockers()");
      const held = blockers.get(probe.known);
      expect(Array.isArray(held) && held.filter((blocker) => blocker.key === probe.other).length === 1, `${probe.other} must block ${probe.known} exactly once after two calls`);
    },
  }),
  "a blocker's titles, when it gives any, are text for pull requests it links": needing({
    features: ["addBlockers", "blockers"], seed: "other",
    reason: "the tracker has no addBlockers or blockers, or the probe names no second ticket (titles are optional, contract 1.6)",
    run: async ({ source, probe }) => {
      await source.addBlockers(probe.known, [present(probe.other, "the second ticket named by the probe")]);
      const blockers = await expectMap(source.blockers([probe.known]), "blockers()");
      const held = blockers.get(probe.known);
      expect(Array.isArray(held), `blockers() must give ${probe.known} a list of blockers after addBlockers`);
      for (const { key, pulls, titles } of held as readonly Blocker[]) {
        if (titles === undefined) continue;
        expect(Object.entries(titles).every(([url, title]) => Object.hasOwn(pulls, url) && typeof title === "string"), `blockers() must give ${key}'s titles as text keyed by a pull request ${key} links`);
      }
    },
  }),
  "claim records the claimant, claims reads the latest one back, and a repeated claim changes nothing": needing({
    features: ["claim", "claims"],
    reason: "the tracker has no claim or claims, which are optional (contract 1.2)",
    run: async ({ source, probe }) => {
      await source.claim(probe.known, "conformance.a");
      expect(await claimantOf(source, probe) === "conformance.a", `claims() must name conformance.a for ${probe.known} after claim(${probe.known}, "conformance.a")`);
      await source.claim(probe.known, "conformance.a");
      expect(await claimantOf(source, probe) === "conformance.a", "a second claim by the same claimant must leave the latest claim as it was");
      await source.claim(probe.known, "conformance.b");
      expect(await claimantOf(source, probe) === "conformance.b", "claims() must name the LATEST claimant: another claimant's claim replaces it");
      const missingClaims = await expectMap(source.claims([probe.missing]), "claims()");
      expect(!missingClaims.has(probe.missing),`claims() must leave out ${probe.missing}, which the tracker has none of`);
    },
  }),
  "comment posts on a ticket in any state, and is refused for a key the tracker has none of": optional("comment", async ({ source, probe }) => {
    await source.comment(probe.known, "commented by the conformance suite");
    const refused = await throws(() => source.comment(probe.missing, "commented by the conformance suite"));
    expect(refused, `comment() must throw for ${probe.missing}, which the tracker has none of`);
  }),
  "complete finishes a ticket once and leaves a finished one alone": optional("complete", async ({ source, probe }) => {
    await source.complete(probe.known, "completed by the conformance suite");
    if (typeof source.stateTypes === "function") {
      const states = await source.stateTypes([probe.known]);
      expect(states.get(probe.known) === "completed","complete() must move the ticket to a completed state");
    }
    await source.complete(probe.known, "completed again");
  }),
};
