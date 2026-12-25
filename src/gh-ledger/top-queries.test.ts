/**
 * no-token: gh -- the wrapper is RUN here against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.
 */
import { parseLedger } from "./parse-ledger.ts";
import { test } from "node:test";
import { NOW, ACCOUNT } from "./wrapper-host-fixture.ts";
import assert from "node:assert/strict";
import { topQueries, UNNAMED_QUERY, renderByQuery } from "./top-queries.ts";
import { topSpender } from "./top-spender.ts";

test("agent-org#1618: a line from before the name was kept still parses, as the unnamed read", () => {
  const old = ["2026-10-16T13:00:00Z", "app:scheduler", "graphql", "", "0", "api graphql", "-", "node /x/src/work-gate.ts", "-", "-", "10", "99"].join("\t");
  const fresh = ["2026-10-16T13:00:01Z", "app:scheduler", "graphql", "", "0", "api graphql repository.issues", "-", "node /x/src/work-gate.ts", "-", "-", "12", "99"].join("\t");
  const [oldEntry, freshEntry] = parseLedger(`${old}\n${fresh}\n`);
  assert.deepEqual([oldEntry.command, oldEntry.query, oldEntry.used, oldEntry.reset], ["api graphql", undefined, 10, 99], "the old line is the entry it always was");
  assert.deepEqual([freshEntry.command, freshEntry.query, freshEntry.used, freshEntry.reset], ["api graphql repository.issues", "repository.issues", 12, 99], "the counter is still taken off the END of a named line");
});

test("agent-org#1618: topQueries ranks the reads by points inside the window, counts a nameless call as such, and `topSpender` says which read", () => {
  const timeAt = (min: number) => new Date(NOW - min * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const line = (min: number, command: string, cost: number | "") => [timeAt(min), ACCOUNT, "graphql", cost, "0", command, "w1", "node /x/src/work-gate.ts", "-"].join("\t");
  const entries = parseLedger([
    line(30, "api graphql repository.issues", 4), line(29, "api graphql repository.issues", 4), line(28, "api graphql viewer", 1),
    line(27, "api graphql", 2), line(26, "pr list", 1), line(200, "api graphql repository.issues", 500),
  ].join("\n"));
  const rows = topQueries(entries, { account: ACCOUNT, since: NOW - 60 * 60_000, until: NOW });
  assert.deepEqual(rows.map((r) => [r.query, r.calls, r.points]), [["repository.issues", 2, 8], [UNNAMED_QUERY, 1, 2], ["viewer", 1, 1]], "`pr list` is not a graphql call by name, and the old call outside the window is not counted");
  assert.deepEqual(topQueries(entries, { account: "someone-else" }), []);
  const spender = topSpender(entries, { account: ACCOUNT, now: NOW });
  assert.match(`${spender?.command}`, /^api graphql repository\.issues$/, "the spender is the read, not `api graphql`");
  const text = renderByQuery(rows, { account: ACCOUNT, since: NOW - 60 * 60_000, until: NOW });
  assert.match(text, /4 graphql calls, 11 points in .*account a11ign-ai-workers\n/);
  assert.match(text, /8 pts .*2 calls .*repository\.issues\n/);
  assert.match(renderByQuery([]), /no graphql calls/);
});
