// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `run` records the argument list and answers a captured connection page: no GitHub CLI runs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readRowsByLabel } from "./rows-by-label.ts";

/**
 * A `run` that records the argument lists it was given and answers each page in turn.
 * @param pages the answers, in call order; the last one answers every call after them
 */
const recording = (...pages: string[]) => {
  const seen: string[][] = [];
  return { seen, run: (arguments_: string[]): string => { seen.push(arguments_); return pages[seen.length - 1] ?? pages.at(-1); } };
};

const SELECT = "number labels(first:50){nodes{name}} closedAt";

/**
 * A connection page as `repository.issues` answers it.
 * @param nodes the issues on the page
 * @param next the cursor of the next page, or null for the last page
 */
const page = (nodes: object[], next: string | null = null) => JSON.stringify({ data: { repository: { issues: { pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes } } } });

test("the CLOSED rows labelled in-progress are a CONNECTION in the repository aimed at, newest first, with the label as a variable and the selection asked: never a `--state closed --label` search", () => {
  const nodes = [{ number: 745, labels: { nodes: [{ name: "in-progress" }] }, closedAt: "2026-10-07T11:49:00Z" }];
  const { seen, run } = recording(page(nodes));
  assert.deepEqual(readRowsByLabel({ label: "in-progress", state: "CLOSED", select: SELECT, newest: 500, repo: "a11ign/agent-org", run }, {} as never), nodes, "the nodes as the connection gives them: `labels` is still `{ nodes }`");
  assert.deepEqual(seen, [["api", "graphql", "-f", "query=query($owner:String!,$name:String!,$label:String!,$after:String){repository(owner:$owner,name:$name){"
    + "issues(states:CLOSED,labels:[$label],first:100,after:$after,orderBy:{field:CREATED_AT,direction:DESC}){pageInfo{hasNextPage endCursor} nodes{number labels(first:50){nodes{name}} closedAt}}}}",
  "-F", "owner=a11ign", "-F", "name=agent-org", "-F", "label=in-progress"]]);
  assert.ok(!seen[0].includes("--search") && !seen[0].includes("--label") && !seen[0].includes("--state"), "no argument is a GitHub search");
  const query = seen[0].find((argument) => argument.startsWith("query=")) ?? "";
  const debris = query.replace(/^.*?pageInfo\{hasNextPage endCursor\} nodes\{/, "");
  assert.ok(!/comments|body/.test(debris), "and the page is the debris: no comments, no body");
});

test("a population of more than one page is read page by page from the cursor, and the cut `newest` asks for is the most it returns", () => {
  const first = Array.from({ length: 100 }, (_, i) => ({ number: 1000 - i }));
  const { seen, run } = recording(page(first, "c100"), page([{ number: 900 }, { number: 899 }]));
  const got = readRowsByLabel({ label: "in-progress", state: "CLOSED", select: "number", newest: 101, run }, {} as never);
  assert.equal(got.length, 101, "cut at the newest 101");
  assert.deepEqual(seen.map((arguments_) => arguments_.filter((argument) => argument.startsWith("after="))), [[], ["after=c100"]], "the second page asks from the first page's cursor");
});

test("a CLOSED read that is refused, or answers something that is no connection, throws: the caller turns it into `null`, never `[]`", () => {
  assert.throws(() => readRowsByLabel({ label: "in-progress", state: "CLOSED", select: SELECT, run: () => { throw new Error("502"); } }, {} as never), /502/);
  assert.throws(() => readRowsByLabel({ label: "in-progress", state: "CLOSED", select: SELECT, run: () => "{}" }, {} as never), /rows labelled in-progress did not come back as a connection/);
});
