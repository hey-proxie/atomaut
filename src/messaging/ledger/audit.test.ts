import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isAnnouncementAsking, isAskingSomething, REQUEST_MARKERS } from "./audit.ts";

describe("an announcement that asks the chairman something is flagged", () => {
  test("a line ending in `?` is flagged, and the same sentence stated is not", () => {
    assert.equal(isAnnouncementAsking("incident:power", "Worker 4 is off.\nShould I switch it on?"), true);
    assert.equal(isAnnouncementAsking("incident:power", "Worker 4 is off.\nI switched it on."), false, "the twin: no question, no flag");
  });

  test("each request marker is flagged on its own, and the control is the text without it", () => {
    for (const marker of REQUEST_MARKERS) assert.equal(isAnnouncementAsking("incident:trunk-red", `Row 7 is waiting: ${marker}worker-4`), true, marker);
    assert.equal(isAnnouncementAsking("incident:trunk-red", "Reply with yes to switch it on"), true, "a request to reply");
    assert.equal(isAnnouncementAsking("incident:trunk-red", "Row 7 is waiting on worker-4"), false, "the twin: none of the markers");
  });

  test("a release quotes a change log, so none of its words is read as asking; the same words in any other announcement still are", () => {
    const release = "release:a11ign/agent-org@v0.156.13";
    for (const text of ["once its answer:ceo is removed", "Shipped. Shall I tell the fleet?", "Shipped. Reply with yes to tell the fleet"]) {
      assert.equal(isAnnouncementAsking(release, text), false, `a release: ${text}`);
      assert.equal(isAnnouncementAsking("incident:trunk-red", text), true, `positive control, not a release: ${text}`);
    }
  });

  test("the text of an ask is a question by the same rule", () => {
    assert.equal(isAskingSomething("Switch worker 4 on?"), true);
  });
});
