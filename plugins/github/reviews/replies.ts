import type { RepliesRequest, Reply } from "../../../src/plugins/contracts/code-host.ts";
import { isWrittenByNamed } from "../account-match.ts";
import { pullOf } from "../pulls/pull-feedback.ts";
import type { PullNode, PullSnapshots } from "../pulls/pull-snapshot.types.ts";

type Node = { author?: { login?: string; __typename?: string } | null; body?: unknown; url?: unknown; createdAt?: string; submittedAt?: string; state?: string };

/**
 * The text of a node, or null when it has none a reviewer could read: not a string, or only whitespace.
 * @param node the node GitHub answered with, whose body is read
 */
const textOf = (node: Node): string | null => (typeof node.body === "string" && node.body.trim() !== "" ? node.body.trim() : null);

/**
 * THE REPLIES ON THE PULL REQUEST AT `url` that `request` names, oldest first, or null for "could not ask": an address that is not a GitHub pull request, a repository `snapshots` cannot read, and a
 * pull request GitHub does not have. Null is never "no replies". A review counts when it is only a comment: an approval or a block is the reviewer's verdict, not a reply to one.
 * Which accounts count is core's, which draws the org's trust line, so the caller names them and this file never returns a stranger's text.
 */
export async function readReplies(url: string, request: RepliesRequest, snapshots: PullSnapshots): Promise<readonly Reply[] | null> {
  const pull = pullOf(url);
  if (pull === null) return null;
  return repliesOrNull(pull, request, snapshots);
}

/** The replies on `pull` that `request` names, read from `snapshots`, or null when the read fails or the answer is of an unexpected shape. */
async function repliesOrNull(pull: { owner: string; repo: string; number: number }, request: RepliesRequest, snapshots: PullSnapshots): Promise<readonly Reply[] | null> {
  try {
    return await repliesFromSnapshot(pull, request, snapshots);
  } catch {
    return null;
  }
}

/** The replies on `pull` that `request` names, read from `snapshots`, or null when the snapshot has no such pull request. THROWS for an answer of an unexpected shape. */
async function repliesFromSnapshot(pull: { owner: string; repo: string; number: number }, request: RepliesRequest, snapshots: PullSnapshots): Promise<readonly Reply[] | null> {
  const pr = (await snapshots.pull(`${pull.owner}/${pull.repo}`, pull.number))?.node;
  if (pr === undefined) return null;
  return candidatesOf(pr).filter(([node]) => isWrittenByNamed(node, request.authors))
    .flatMap(([node, at]) => replyOf(node, at) ?? [])
    .filter((reply) => reply.at > request.since)
    .sort((a, b) => a.at - b.at);
}

/** Every node of `pr` a reply could be: its commented reviews, its conversation comments and the comments of its review threads, each with the time it was posted. */
function candidatesOf(pr: PullNode): [Node, string | undefined][] {
  const threaded: Node[] = (pr.reviewThreads?.nodes ?? []).flatMap((thread: { comments?: { nodes?: Node[] } }) => thread.comments?.nodes ?? []);
  return [
    ...(pr.reviews?.nodes ?? []).filter((review: Node) => review.state === "COMMENTED").map((review: Node): [Node, string | undefined] => [review, review.submittedAt]),
    ...[...(pr.comments?.nodes ?? []), ...threaded].map((node: Node): [Node, string | undefined] => [node, node.createdAt]),
  ];
}

/**
 * One node of GitHub's answer as a reply, or null when it says nothing a reviewer could read (no text, no author, no time, no address).
 * @param node one node of GitHub's answer
 * @param at when the node was posted, as GitHub spells it, or none
 */
function replyOf(node: Node, at: string | undefined): Reply | null {
  const posted = Date.parse(at ?? "");
  const author = node.author?.login;
  const text = textOf(node);
  if (Number.isNaN(posted) || typeof author !== "string" || typeof node.url !== "string") return null;
  return text === null ? null : { author, at: posted, url: node.url, text };
}
