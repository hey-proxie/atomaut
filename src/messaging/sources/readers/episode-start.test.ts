import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

import { readEpisodeStart } from "./episode-start.ts";
import { KEY, ledgerOf, line } from "./fix-rows.test.ts";
import { fakeGithub, freshDirectory, readersFor } from "./readers-fixture.test.support.ts";

describe("readEpisodeStart", () => {
  test("is when the chairman was first told of the open episode, not the later update or reminder", () => {
    const ledgerPath = ledgerOf(line({ ts: "2026-10-04T10:00:00Z", kind: "first" }), line({ ts: "2026-10-04T11:00:00Z", kind: "reminder" }), line({ ts: "2026-10-04T11:30:00Z", kind: "update" }));
    assert.equal(readEpisodeStart({ ledgerPath, key: KEY }), Date.parse("2026-10-04T10:00:00Z"));
  });

  test("after a clear it is the NEXT episode's first send, and null when no episode is open", () => {
    const cleared = [line({ ts: "2026-10-04T10:00:00Z", kind: "first" }), line({ ts: "2026-10-04T10:40:00Z", kind: "cleared" })];
    assert.equal(readEpisodeStart({ ledgerPath: ledgerOf(...cleared), key: KEY }), null);
    const reopened = ledgerOf(...cleared, line({ ts: "2026-10-04T13:00:00Z", kind: "first" }));
    assert.equal(readEpisodeStart({ ledgerPath: reopened, key: KEY }), Date.parse("2026-10-04T13:00:00Z"));
  });

  test("a failed send is not being told, a withdrawn digest entry ends the episode, and another key's lines are not this one's", () => {
    const ledgerPath = ledgerOf(line({ ts: "2026-10-04T10:00:00Z", kind: "first", status: "failed" }), line({ ts: "2026-10-04T10:05:00Z", kind: "first", status: "sent", key: "incident:fleet-down" }), line({ ts: "2026-10-04T10:10:00Z", kind: "first", status: "digested" }),
      line({ ts: "2026-10-04T10:20:00Z", kind: "withdrawn", status: "withdrawn" }));
    assert.equal(readEpisodeStart({ ledgerPath, key: KEY }), null);
    assert.equal(readEpisodeStart({ ledgerPath, key: "incident:fleet-down" }), Date.parse("2026-10-04T10:05:00Z"));
  });

  test("a missing ledger is no episode, and createReaders reads the ledger beside the samples unless told otherwise", () => {
    const absentPath = join(freshDirectory(), "absent.jsonl");
    assert.equal(readEpisodeStart({ ledgerPath: absentPath, key: KEY }), null);
    const stateDirectory = freshDirectory();
    writeFileSync(join(stateDirectory, "ledger.jsonl"), `${JSON.stringify(line({ ts: "2026-10-04T10:00:00Z", kind: "first" }))}\n`);
    assert.equal(readersFor({ github: fakeGithub(), stateDir: stateDirectory }).readers.readEpisodeStart(KEY), Date.parse("2026-10-04T10:00:00Z"));
  });
});
