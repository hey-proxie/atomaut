/** HEY-690: a second reading of a large organisation's line is answered from what the first one kept, so an unchanged list costs nothing */
import assert from "node:assert/strict";
import { test } from "node:test";

import { GhFailureError } from "../gh.ts";
import { lineReadsOf } from "./code-host-reads.ts";

const REPOSITORIES = Array.from({ length: 150 }, (_, at) => ({ nameWithOwner: `org/r${at}`, pullRequests: { totalCount: 0, nodes: [] } }));
const LISTING = { repositoryOwner: { repositories: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: REPOSITORIES } } };

const printed = (status: string): string => `HTTP/2.0 ${status}\nEtag: "v1"\n\n{"total_count":0,"workflow_runs":[]}`;

const gh = async (arguments_: readonly string[]): Promise<string> => {
  if (arguments_[1] === "graphql") return JSON.stringify({ data: LISTING });
  if (arguments_.every((each) => !each.startsWith("If-None-Match"))) return printed("200 OK");
  throw new GhFailureError(arguments_, { status: 1, stdout: printed("304 Not Modified"), stderr: "gh: HTTP 304\n" });
};

test("HEY-690: every list of 150 repositories is unchanged the second time round", async () => {
  let unchanged = 0;
  const reads = lineReadsOf({ ghAsync: gh, counter: { notModified: () => { unchanged += 1; } } } as never);
  await reads.readJobLine("org");
  assert.deepEqual(await reads.readJobLine("org"), { running: 0, waitingSince: [], openPulls: Object.fromEntries(REPOSITORIES.map(({ nameWithOwner }) => [nameWithOwner, { count: 0, urls: [] }])) });
  assert.equal(unchanged, 300);
});
