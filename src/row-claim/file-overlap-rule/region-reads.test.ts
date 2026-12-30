/** Tests of `region-reads.ts`. */
import assert from "node:assert/strict";
import { afterEach,test } from "node:test";

import { claimedRow,TRACKER } from "../../packaging/region-overlap/claimed-region-overlap.test.support.ts";
import type { ClaimedRowFixture, ConnectionPage } from "../../packaging/region-overlap/claimed-region-overlap.types.ts";
import { forgetActivation } from "../../plugins/active.ts";

const { claimedRegionsOf, lookupClaimedRegions } = await import("./region-reads.ts");

afterEach(() => forgetActivation());

/**
 * The connection's answer for rows written in the `gh issue list --json` shape. The claim does not send `--label`, which `gh` turns into a search,
 * so the fake answers the GraphQL `issues(labels:)` read and refuses an argv carrying either search flag.
 * @param rows the rows the connection answers with
 * @param options the page state
 * @param options.hasNextPage whether a further page exists
 */
const connection = (rows: ClaimedRowFixture[], { hasNextPage = false }: ConnectionPage = {}) => JSON.stringify({ data: { repository: { issues: {
  pageInfo: { hasNextPage, endCursor: hasNextPage ? "cursor" : null },
  nodes: rows.map((row) => ({ number: row.number, body: row.body, labels: { nodes: row.labels }, blockedBy: row.blockedBy })),
} } } });

test("(7) the claimed-row read failing is `null`, never `[]`: a throw, a bad payload and a list that is never whole are each unreadable", () => {
  assert.equal(lookupClaimedRegions({ run: () => { throw new Error("gh: 502"); }, repo: TRACKER }), null);
  assert.equal(lookupClaimedRegions({ run: () => "not json", repo: TRACKER }), null);
  const page = Array.from({ length: 100 }, (_, i) => claimedRow(1000 + i, [`src/f${i}.mjs`]));
  assert.equal(lookupClaimedRegions({ run: () => connection(page, { hasNextPage: true }), repo: TRACKER }), null, "a list with a next page it will not read is cut short");
  const pages = [connection(page, { hasNextPage: true }), connection(page.slice(0, 99).map((row, i) => ({ ...row, number: 2000 + i })))];
  assert.equal(lookupClaimedRegions({ run: () => pages.shift() as string, repo: TRACKER })?.length, 199, "control: the last page ending the list reads every page");
  assert.equal(claimedRegionsOf(null), null);
});
