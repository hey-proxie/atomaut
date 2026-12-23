/**
 * A ticket's blockers and the pull requests it links: the relations Linear stores, and the state of each pull request.
 */
import type { Blocker, PullState } from "../../src/plugins/contracts/tracker.ts";
import type { Client } from "./call-send.ts";
import { eachIssue, issue, noSuchTicket, query } from "./graphql-requests.ts";

/** A ticket's links, as read for the state of its pull requests. Linear's GitHub integration keeps each one's state in its metadata. */
type Attached = { attachments: { nodes: { url: string; sourceType: string; title?: string | null; metadata: { status?: string } | null }[] } };
const ATTACHED_PULLS = "attachments { nodes { url sourceType title metadata } }";

/**
 * Linear stores "A blocks B" once, on A: B reads its blockers as the inverse relations of type `blocks`.
 * @param client the Linear client
 * @param keys the keys of the tickets whose blockers are read
 */
export async function blockersOf(client: Client, keys: readonly string[]): Promise<ReadonlyMap<string, readonly Blocker[]>> {
  type Related = { inverseRelations: { nodes: { type: string; issue: { identifier: string; branchName: string; state: { type: string; name: string } } & Attached }[] } };
  const found = await eachIssue<Related>(client, keys, `inverseRelations(includeArchived: true) { nodes { type issue { identifier branchName state { type name } ${ATTACHED_PULLS} } } }`);
  return new Map([...found].map(([key, node]) => [key, node.inverseRelations.nodes.filter(({ type }) => type === "blocks")
    .map(({ issue }): Blocker => {
      const titles = linkedTitles(issue);
      return { key: issue.identifier, state: issue.state.type, status: issue.state.name, branch: issue.branchName, pulls: linkedPulls(issue), ...(Object.keys(titles).length === 0 ? {} : { titles }) };
    })]));
}

/** The state of each pull request a ticket links, by URL. Its other links, such as an upload, are left out. PURE.
 * @param node the ticket's links, as read for its pull requests
 */
function linkedPulls(node: Attached): Record<string, PullState> {
  return Object.fromEntries(node.attachments.nodes.filter(({ sourceType }) => sourceType === "github").map(({ url, metadata }) => [url, pullState(metadata?.status)]));
}

/** A pull request's state from Linear's word for it: `merged` and `closed` are final, and anything else, a draft included, is still open. PURE.
 * @param status Linear's word for the pull request's state, or undefined
 */
export function pullState(status: string | undefined): PullState {
  return status === "merged" || status === "closed" ? status : "open";
}

/** The title of each pull request a ticket links, by URL, from the GitHub attachment's title. A pull request whose attachment has no title is left out. PURE.
 * @param node the ticket's links, as read for its pull requests
 */
function linkedTitles(node: Attached): Record<string, string> {
  const titled = node.attachments.nodes.flatMap(({ url, sourceType, title }) => (sourceType === "github" && title?.trim() ? [[url, title.trim()] as const] : []));
  return Object.fromEntries(titled);
}

export async function addBlockersTo(client: Client, identifier: string, blockerKeys: readonly string[]): Promise<void> {
  type Blocked = { id: string; inverseRelations: { nodes: { type: string; issue: { identifier: string } }[] } };
  const found = await issue<Blocked>(client, identifier, "id inverseRelations(includeArchived: true) { nodes { type issue { identifier } } }");
  if (found === null) throw noSuchTicket(identifier);
  const already = new Set(found.inverseRelations.nodes.filter(({ type }) => type === "blocks").map(({ issue: blocker }) => blocker.identifier));
  const missing = [...new Set(blockerKeys)].filter((key) => !already.has(key));
  if (missing.length === 0) return;
  const ids = await eachIssue<{ id: string }>(client, missing, "id");
  for (const key of missing) await recordBlocker(client, { key, found: ids.get(key) }, { id: found.id, identifier });
}

/** Records through `client` that the ticket `blocker` names blocks the `blocked` one. Throws when Linear has no such ticket or does not record it.
 * "A blocks B" is stored on A, with B as the related issue: the same relation `blockers` reads back from B.
 * @param client the Linear client
 * @param blocker the ticket that blocks, by its key and the found id
 * @param blocked the ticket that is blocked, by its id and key
 */
async function recordBlocker(client: Client, blocker: Readonly<{ key: string; found: { id: string } | undefined }>, blocked: Readonly<{ id: string; identifier: string }>): Promise<void> {
  if (blocker.found === undefined) throw noSuchTicket(blocker.key);
  const { issueRelationCreate }: { issueRelationCreate: { success: boolean } } = await query(client,
    "mutation($issueId: String!, $relatedIssueId: String!) { issueRelationCreate(input: { issueId: $issueId, relatedIssueId: $relatedIssueId, type: blocks }) { success } }",
    { issueId: blocker.found.id, relatedIssueId: blocked.id });
  if (!issueRelationCreate.success) throw new Error(`Linear did not record that ${blocker.key} blocks ${blocked.identifier}`);
}

export async function pullStatesOf(client: Client, keys: readonly string[]): Promise<Map<string, Record<string, PullState>>> {
  const found = await eachIssue<Attached>(client, keys, ATTACHED_PULLS);
  return new Map([...found].map(([key, node]) => [key, linkedPulls(node)]));
}
