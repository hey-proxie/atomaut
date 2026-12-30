/** The checks of a failing check's log, a review claim and the verdict door. */

import { present } from "../../../../lib/present.ts";
import type { Subject } from "../../rows-support.types.ts";
import { expect, isString } from "../../suite.ts";
import type { Conditional } from "../../suite.types.ts";
import { withCheck, withClaim } from "../probe-guards.ts";

export const CHECK_AND_CLAIM_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  "readCheckLog reads the log behind a failing check": withCheck("no check's log is read", async ({ host, check }) => {
    const log = await host.readCheckLog(check.detailsUrl);
    expect(isString(log) && log.includes(check.log), `readCheckLog(${check.detailsUrl}) must read the log the host holds`);
  }),
  "a claim written on a head is read back from it": withClaim("no claim is written", async ({ host, claim }) => {
    const description = `claimed by conformance at ${new Date(0).toISOString()}, lease 60 min`;
    const before = await host.readReviewClaims(claim.repository, claim.head);
    expect("entries" in before, `readReviewClaims(${claim.repository}, ${claim.head}) must read the head the probe names`);
    expect(await host.writeReviewClaim({ repository: claim.repository, head: claim.head, description, environment: claim.environment }) === null, "writeReviewClaim must answer null once the claim is written");
    const after = await host.readReviewClaims(claim.repository, claim.head);
    expect("entries" in after && after.entries.length === before.entries.length + 1 && after.entries.some((entry) => entry.description === description), "the claim written must be read back among the head's entries");
  }),
  "the verdict door is a file the plugin ships, with the program that installs it": {
    applies: ({ host }) => host.verdictDoor !== undefined,
    reason: "the code host ships no verdict door, which is optional (contract 1.5)",
    run: ({ host }) => {
      const door = present(host.verdictDoor, "the verdict door of the code host");
      expect(isString(door.source) && door.source.startsWith("/") && isString(door.installer) && door.installer.startsWith("/"), "verdictDoor must be { source, installer }, each an absolute path");
    },
  },
};
