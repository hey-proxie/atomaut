/** HEY-642: a proposal is tried on holdout cases that are of no ticket that showed the problem. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { evidenceTickets, heldOutCases } from "./cases.ts";
import { writeCase } from "./propose.test.support.ts";
import type { RankInput } from "./rank.types.ts";

test("no development case and no case of a ticket of the evidence is chosen", () => {
  const stateDirectory = temporaryDirectory("improve-cases-");
  assert.deepEqual(heldOutCases(stateDirectory, []), []);
  writeCase(stateDirectory, "H-2", "holdout");
  writeCase(stateDirectory, "H-1", "holdout");
  writeCase(stateDirectory, "T-1", "holdout");
  writeCase(stateDirectory, "D-1", "development");
  assert.deepEqual(heldOutCases(stateDirectory, ["T-1"]), ["H-1", "H-2"]);
});

const input: RankInput = {
  sendBacks: [
    { at: 0, url: "u/old", head: "h", kind: "code", reason: "acceptance" },
    { at: 0, url: "u/held", head: "h", kind: "held", reason: "acceptance" },
    { at: 0, url: "u/other", head: "h", kind: "code", reason: "untested" },
    { at: 0, url: "u/unknown", head: "h", kind: "code", reason: "acceptance" },
  ],
  lessons: [{ repository: "o/app", id: "L1", text: "t", since: 0, confirmedAt: 0, runs: ["T-7@1", "T-8@2"] }, { repository: "o/web", id: "L1", text: "t", since: 0, confirmedAt: 0, runs: ["T-9@1"] }],
  ticketByPull: new Map([["u/old", "T-old"], ["u/held", "T-held"], ["u/other", "T-other"]]),
  tickets: [], since: 1, until: 2,
};

test("the evidence of a send-back reason is every ticket on record sent back for it, also before the window", () => {
  assert.deepEqual(evidenceTickets({ fingerprint: "send-back:acceptance", label: "", tickets: ["T-1"] }, input), ["T-1", "T-old"]);
});

test("the evidence of a lesson is every run it cites, of its own repository", () => {
  assert.deepEqual(evidenceTickets({ fingerprint: "lesson:o/app:L1", label: "", tickets: ["T-7"] }, input), ["T-7", "T-8"]);
});
