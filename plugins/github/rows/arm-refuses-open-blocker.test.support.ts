/** The sweep over one open pull request (#3507): #3422's edges and what `gh` answers, shared by the unit and end-to-end tests. */
import type { GhCases } from "../../../src/pulls/auto-arm-sweep-process.test.support.types.ts";
import { printed } from "./sweep-drive.test.support.ts";

export const REPO = "a11ign/a11ign";
const node = (number: number, state: string) => ({ number, state, title: `row ${number}`, url: `https://github.com/${REPO}/issues/${number}` });
const edges = (...nodes: ReturnType<typeof node>[]) => ({ blockedBy: { nodes, totalCount: nodes.length } });

/** #3422's real edge list: two nodes, #3509 OPEN and #3414 CLOSED. */
export const EDGES_3422 = edges(node(3509, "OPEN"), node(3414, "CLOSED"));
export const CLEARED_3422 = edges(node(3509, "CLOSED"), node(3414, "CLOSED"));
export const UNBLOCKED = edges();
export const BODY = "Closes #3422\n\nAcceptance:\n```bash\npnpm test\n```";

/** `rows` is the edge list per row, or "fail". */
export type Fixture = { rows: Record<number, unknown>; body?: string; existingComment?: string };

export function casesFor({ rows, body = BODY, existingComment = "" }: Fixture): GhCases {
  return [...rowCases(rows), ...pullCases({ body, existingComment })];
}

function rowCases(rows: Fixture["rows"]): GhCases {
  const listed = Object.entries(rows).map(([row, edgeList]): GhCases[number] =>
    [`*issue view ${row} *`, edgeList === "fail" ? { fail: "HTTP 502" } : { out: JSON.stringify(edgeList) }]);
  return [...listed, ["*issue view*", { fail: "HTTP 404" }]];
}

const pullCases = ({ body, existingComment }: { body: string; existingComment: string }): GhCases => [
  ["*timelineItems*", printed('{"mergeQueueEntry":null,"timelineItems":{"nodes":[]}}')],
  ["*api graphql*", printed('[{"number":3507,"isDraft":false,"merged":false,"autoMergeRequest":null,"mergeQueueEntry":null}]')],
  ["*--json comments*", { out: JSON.stringify({ comments: [{ body: existingComment }] }) }],
  ["*--json body -q .body", { out: body }],
  ["*--json labels*", printed("[]")],
  ["*--json author*", printed("worker-1")],
  ["*--json headRefOid*", printed("11aa53a")],
  ["*check-runs*", printed("9")],
];
