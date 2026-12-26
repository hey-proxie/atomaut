// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a fixture for test fakes of `gh`; it spawns nothing and reaches nothing

import type { ByLabelRead, ClosedAnswerRead, ConnectionPaging, FakeLabel, FakeRow, RowsSinceRead, SelectionScan } from "./rows-by-label-fixtures.types.ts";

/**
 * The GraphQL pool probe's answer: the `X-Ratelimit-*` headers a real response carries, which `poolFromResponse` reads (#1523).
 * @param remaining the requests left in the window
 * @param limit the window's request limit, 5000 by default
 */
export function poolProbeAnswer(remaining: number, limit = 5000): string {
  return `HTTP/2 200\nX-Ratelimit-Limit: ${limit}\nX-Ratelimit-Remaining: ${remaining}\nX-Ratelimit-Resource: graphql\n\n{"data":{"viewer":{"login":"x"}}}`;
}

/**
 * What a `gh api graphql` argv asked of the by-label read, or `null` when it is some other call.
 * The claim path reads `repository.issues(labels:)` over graphql, since `gh issue list --label` is sent as a search.
 * @param commandArguments the arguments of the `gh` call
 */
export function readsRowsByLabel(commandArguments: readonly string[]): ByLabelRead | null {
  if (commandArguments[0] !== "api" || commandArguments[1] !== "graphql") return null;
  const query = commandArguments.find((argument) => argument.startsWith("query=")) ?? "";
  const state = /issues\(states:(OPEN|CLOSED),labels:\[\$label\]/.exec(query)?.[1];
  const label = commandArguments.find((argument) => argument.startsWith("label="))?.slice("label=".length);
  return state === undefined || label === undefined ? null : { label, state: state as "OPEN" | "CLOSED" };
}

/**
 * What a `gh api graphql` argv asked of the gate's CLOSED ANSWER READ (`closedRowsCarrying` in `work-gate.ts`): the connection it asked of (`issues`, or
 * `pullRequests` for the closed and merged pull requests) and the answer labels it asked for, one alias each. `null` when it is some other call.
 * @param commandArguments the arguments of the `gh` call
 */
export function readsClosedAnswerRows(commandArguments: readonly string[]): ClosedAnswerRead | null {
  if (commandArguments[0] !== "api" || commandArguments[1] !== "graphql") return null;
  const query = commandArguments.find((argument) => argument.startsWith("query=")) ?? "";
  const aliases = query.matchAll(/a\d+: (issues|pullRequests)\(labels: \[("(?:[^"\\]|\\.)*")\]/g).toArray();
  if (aliases.length === 0) return null;
  return { kind: aliases[0][1] as "issues" | "pullRequests", names: aliases.map((alias) => JSON.parse(alias[2]) as string) };
}

/** The closed answer read's answer for `rows` (written as `gh` gave them, `labels` possibly bare names), all under one alias: the reader keeps a row once whichever alias carries it. */
export function closedAnswerConnection(rows: readonly FakeRow[]): string {
  return JSON.stringify({ data: { repository: { a0: { nodes: rows.map((row) => ({ ...row, labels: { nodes: (row.labels ?? []).map(namedLabel) } })) } } } });
}

/**
 * Is this argv the gate's read of the newest-UPDATED closed rows (`readRecentlyClosed`)?
 * @param commandArguments the arguments of the `gh` call
 */
export function readsRecentlyClosed(commandArguments: readonly string[]): boolean {
  return commandArguments[0] === "api" && commandArguments[1] === "graphql" && commandArguments.some((argument) => argument.startsWith("query=") && argument.includes("issues(states:CLOSED,first:$first,orderBy:{field:UPDATED_AT"));
}

/** That read's answer for `rows` -- `{ number, closedAt, updatedAt }`, newest update first -- as the connection gives it. */
export function recentlyClosedConnection(rows: readonly object[]): string {
  return JSON.stringify({ data: { repository: { issues: { nodes: rows } } } });
}

/**
 * `connectionOf`, with each node cut to the fields the read SELECTED, as GitHub answers: a connection never returns a field the query did not ask for. A fake that
 * answers whole rows would make a row read for its labels differ from the same row made from the open list, which carries only the fields it was asked.
 * @param rows the rows the fake holds
 * @param commandArguments the arguments of the `gh` call, whose query names the fields selected
 * @param options the paging of the answer
 * @param options.hasNextPage whether the answer has another page
 */
export function connectionOfSelected(rows: readonly FakeRow[], commandArguments: readonly string[], options: ConnectionPaging = {}): string {
  const fields = selectedFieldsOf(commandArguments);
  const answer = JSON.parse(connectionOf(rows, options));
  if (fields !== null) answer.data.repository.issues.nodes = answer.data.repository.issues.nodes.map((node: Record<string, unknown>) => Object.fromEntries(fields.map((field) => [field, node[field]])));
  return JSON.stringify(answer);
}

/**
 * The names a by-label read selected of each row (`number labels(first:50){nodes{name}} body` is `number`, `labels`, `body`), or `null` when the argv is not that read.
 * @param commandArguments the arguments of the `gh` call
 */
export function selectedFieldsOf(commandArguments: readonly string[]): string[] | null {
  const query = commandArguments.find((argument) => argument.startsWith("query=")) ?? "";
  const selection = /pageInfo\{hasNextPage endCursor\} nodes\{(.*)\}\}\}\}$/.exec(query)?.[1];
  if (selection === undefined) return null;
  return topLevelNamesOf(selection);
}

function topLevelNamesOf(selection: string): string[] {
  let scan: SelectionScan = { names: [], depth: 0, word: "" };
  const padded = `${selection} `;
  for (const char of padded) scan = scanSelectionChar(scan, char);
  return scan.names;
}

function scanSelectionChar({ names, depth, word }: SelectionScan, char: string): SelectionScan {
  if (depth === 0 && /\w/.test(char)) return { names, depth, word: word + char };
  return { names: word === "" ? names : [...names, word], depth: depth + nestingChangeOf(char), word: "" };
}

function nestingChangeOf(char: string): number {
  if (char === "(" || char === "{") return 1;
  return char === ")" || char === "}" ? -1 : 0;
}

/**
 * A label as the connection gives it: a bare name becomes `{ name }`.
 * @param label the label as `gh` gave it, a name or an object
 */
function namedLabel(label: FakeLabel | string): FakeLabel {
  return typeof label === "string" ? { name: label } : label;
}

/** The connection's answer for `rows`, one page unless `hasNextPage` says there is another. */
export function connectionOf(rows: readonly FakeRow[], { hasNextPage = false }: ConnectionPaging = {}): string {
  return JSON.stringify({ data: { repository: { issues: {
    pageInfo: { hasNextPage, endCursor: hasNextPage ? "cursor" : null },
    nodes: rows.map((row) => ({ ...row, labels: { nodes: (row.labels ?? []).map(namedLabel) }, blockedBy: row.blockedBy ?? { nodes: [] },
      ...(Array.isArray(row.comments) ? { comments: { nodes: row.comments } } : {}),
      ...(Array.isArray(row.closedByPullRequestsReferences) ? { closedByPullRequestsReferences: { nodes: row.closedByPullRequestsReferences } } : {}) })),
  } } } });
}

/**
 * The connection's answer for `commandArguments` over `rows`, already in the order the read asked (newest first): the page at `after` (a cursor this function made), 100 rows of it,
 * and `hasNextPage` when more follow. Throws when `commandArguments` is not a rows-since read, so a fake that routes by it cannot answer another call by accident.
 * @param commandArguments the arguments of the `gh` call, a rows-since read
 * @param rows the rows the fake holds
 */
export function sinceAnswer(commandArguments: readonly string[], rows: readonly FakeRow[]): string {
  const asked = readsRowsSince(commandArguments);
  if (asked === null) throw new Error(`not a rows-since read: ${commandArguments.join(" ").slice(0, 120)}`);
  const PAGE = 100;
  const from = asked.after === null ? 0 : Number(asked.after.replace(/^c/, ""));
  const page = rows.slice(from, from + PAGE);
  const isMore = from + PAGE < rows.length;
  return JSON.stringify({ data: { repository: { [asked.kind]: {
    pageInfo: { hasNextPage: isMore, endCursor: isMore ? `c${from + PAGE}` : null }, nodes: page.map(asNodes),
  } } } });
}

/**
 * A fake row's arrays become connections (`{ nodes }`), and a bare label name becomes `{ name }`, as the connection gives them.
 * @param row the fake row to answer as a connection node
 */
function asNodes(row: FakeRow): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Array.isArray(value) ? { nodes: value.map(namedLabel) } : value]));
}

/**
 * What a `gh api graphql` argv asked of a rows-since read, or `null` when it is some other call. `after` is the page cursor, `null` for the first page.
 * A merged or closed list is read over graphql, `repository.pullRequests(states:)` or `repository.issues(states:)`, not with a `gh` search, so a fake answers it in the connection's shape.
 * @param commandArguments the arguments of the `gh` call
 */
export function readsRowsSince(commandArguments: readonly string[]): RowsSinceRead | null {
  if (commandArguments[0] !== "api" || commandArguments[1] !== "graphql") return null;
  const query = commandArguments.find((argument) => argument.startsWith("query=")) ?? "";
  const asked = /(issues|pullRequests)\(states:\[([A-Z,]+)\],(?:labels:\[\$label\],)?first:\d+,after:\$after,orderBy:\{field:(CREATED_AT|UPDATED_AT),/.exec(query);
  if (asked === null) return null;
  const variable = (name: string): string | null => commandArguments.find((argument) => argument.startsWith(`${name}=`))?.slice(name.length + 1) ?? null;
  return { kind: asked[1] as "issues" | "pullRequests", states: asked[2].split(","), orderBy: asked[3] as "CREATED_AT" | "UPDATED_AT",
    label: variable("label"), repo: `${variable("owner")}/${variable("name")}`, after: variable("after") };
}
