import assert from "node:assert/strict";
import { test } from "node:test";

import { substituteCodeHost } from "../../plugins/active.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import { issuePages, pullPages } from "./page-walk.ts";

/** A code host of contract 5.11, whose listings answer `issues` and `pulls`: a field a row has none of given as `null`, or a listing that could not be read. */
const hostListing = (issues: object, pulls: object) => ({ rows: { runnerWith, issueListingOf: () => issues, pullListingOf: () => pulls } }) as unknown as CodeHost;

/** A runner that is never run: the listings here are given. */
const runnerWith = () => String;

test("5.12: a 5.11 host's listed rows are read with the fields it gave as null left out, and an unreadable listing stays one", () => {
  const refused = { unreadable: "not JSON" };
  substituteCodeHost(hostListing({ rows: [{ number: 1, closedAt: null, stateReason: null, blockedBy: null }] }, refused));
  const read = [issuePages({ state: "open", fields: ["number"] })(5, "issues"), pullPages({ state: "open", fields: ["number"] })(5, "pulls")];
  substituteCodeHost(null);
  assert.deepEqual(read, [{ rows: [{ number: 1 }] }, refused]);
});
