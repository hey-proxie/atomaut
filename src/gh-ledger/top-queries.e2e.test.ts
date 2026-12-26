/**
 * no-token: gh -- the wrapper is RUN here against a stub `gh-real` the test writes (`A11Y_GH_REAL`); no real `gh` starts and nothing reaches the network or any account's config.
 */
import { parseLedger } from "./parse-ledger.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { host } from "./wrapper-host-fixture.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { main } from "../gh-ledger-program.ts";

const ISSUE_CLOSERS = '{ repository(owner: "a11ign", name: "agent-org") { issue(number: 7) { closedByPullRequestsReferences(first: 20) { nodes { number state mergedAt } } } } }';

const commandsOf = (ledger: string) => parseLedger(readFileSync(ledger, "utf8")).map((entry) => entry.command);

test("agent-org#1618: the wrapper names the read an `api graphql` call made, in the command field, and the reader takes the name off it", () => {
  const rig = host();
  assert.equal(rig.run({}, "", "api", "graphql", "-f", `query=${ISSUE_CLOSERS}`).status, 0);
  assert.equal(rig.run({}, "", "api", "graphql", "-f", "query=query ClosedRows($o:String!){ repository(owner:$o){ issues(first:100){ nodes{ id } } } }", "-f", "o=a").status, 0);
  assert.equal(rig.run({}, "", "api", "graphql", "-F", "query=query{ rateLimit{cost} repositoryOwner(login:\"x\"){ projectV2(number:3){ items(first:100){ nodes{ id } } } } }").status, 0);
  const file = join(rig.root, "q.graphql");
  writeFileSync(file, "{ viewer { login } }");
  assert.equal(rig.run({}, "", "api", "graphql", "-F", `query=@${file}`).status, 0);
  assert.equal(rig.run({}, "", "pr", "list").status, 0);
  assert.deepEqual(commandsOf(rig.ledger), [
    "api graphql repository.issue.closedByPullRequestsReferences",
    "api graphql ClosedRows",
    "api graphql repositoryOwner.projectV2.items",
    "api graphql viewer",
    "pr list",
  ]);
  const entries = parseLedger(readFileSync(rig.ledger, "utf8"));
  assert.deepEqual(entries.map((entry) => entry.query), ["repository.issue.closedByPullRequestsReferences", "ClosedRows", "repositoryOwner.projectV2.items", "viewer", undefined], "`pr list` carries no query key");
  assert.equal(entries[0].resource, "graphql", "naming the read leaves the call priced as the pool's");
});

test("agent-org#1618: a graphql call whose body the wrapper cannot read stays `api graphql` -- never a guess -- and a name cannot carry a tab or text of the query", () => {
  const rig = host();
  const body = join(rig.root, "body.json");
  writeFileSync(body, JSON.stringify({ query: ISSUE_CLOSERS }));
  assert.equal(rig.run({}, "", "api", "graphql", "--input", body).status, 0);
  assert.equal(rig.run({}, "", "api", "graphql", "-F", "query=@/nonexistent/q.graphql").status, 0);
  assert.equal(rig.run({}, "", "api", "graphql", "-f", "query=this is not a query").status, 0);
  assert.equal(rig.run({}, "", "api", "graphql", "-f", "query={ evil\tfield\n(x:\"; rm -rf /\") { a } }").status, 0);
  const lines = readFileSync(rig.ledger, "utf8").trimEnd().split("\n");
  assert.equal(lines.length, 4, "one call, one line, whatever the query held");
  assert.deepEqual(commandsOf(rig.ledger).slice(0, 3), ["api graphql", "api graphql", "api graphql"]);
  assert.ok(commandsOf(rig.ledger)[3].split(" ").every((w, i) => i < 2 || /^[A-Za-z0-9_.]*$/.test(w)), "only identifiers reach the line");
  assert.ok(lines.every((line) => line.split("\t").length === 12), "the field count is the one every older reader expects");
});

test("agent-org#1618: `--by-query` is the command that prints the table for a window", async () => {
  const rig = host();
  assert.equal(rig.run({}, "", "api", "graphql", "-f", `query=${ISSUE_CLOSERS}`).status, 0);
  const run = (...flags: string[]) => inProcess(() => main([rig.ledger, "--by-query", ...flags]));
  const all = await run();
  assert.equal(all.status, 0, all.stderr);
  assert.match(all.stdout, /1 graphql calls, 1 points/);
  assert.match(all.stdout, /repository\.issue\.closedByPullRequestsReferences\n$/);
  const windowed = await run("--since", "2999-01-01T00:00:00Z");
  assert.match(windowed.stdout, /no graphql calls/, "the window bounds the table");
  const invalid = await run("--since", "not a time");
  assert.equal(invalid.status, 2);
});
