/** An issue's node as the port's `TicketItem`: its fields and relations. */

import type { ChangeRef, ItemRef, ItemRelations, TicketItem } from "../../../../src/ticket-port/port.types.ts";
import type { IssueNode, ReferencedNode, Repository, TimelineNode } from "../adapter.types.ts";
import { flagsOf } from "./flags.ts";
import { readNode } from "./issue-read.ts";
import { stateOf } from "./states.ts";
import { eventsOf } from "./timeline-events.ts";
import { TRACKER } from "./tracker.ts";

const refOf = (repository: Repository, node: ReferencedNode): ItemRef => ({ tracker: TRACKER, scope: String(node?.repository?.nameWithOwner ?? repository.scope), id: Number(node?.number) });

export function readItemOf(repository: Repository, target: ItemRef): TicketItem | null {
  if (target.tracker !== TRACKER || target.scope !== repository.scope) return null;
  const node = readNode(repository, target.id);
  if (node === null) return null;
  const timeline: TimelineNode[] = node.timelineItems?.nodes ?? [];
  return {
    ref: target, title: String(node.title ?? ""), body: String(node.body ?? ""), state: stateOf(node, repository.vocab), flags: flagsOf(repository, node, timeline),
    relations: relationsOf(repository, node), events: eventsOf(node, timeline, repository.vocab),
  } satisfies TicketItem;
}

function relationsOf(repository: Repository, node: IssueNode): ItemRelations {
  const body = String(node.body ?? "");
  return {
    blockedBy: (node.blockedBy?.nodes ?? []).filter((b) => b?.state !== "CLOSED").map((b) => refOf(repository, b)),
    parent: node.parent ? refOf(repository, node.parent) : null,
    children: (node.subIssues?.nodes ?? []).map((child) => refOf(repository, child)),
    linkedChanges: linkedChangesOf(repository, node),
    notBefore: repository.vocab.waits.notBeforeDate(body),
    waitingFor: repository.vocab.waits.parse(body).map((wait) => wait.text),
  };
}

function linkedChangesOf(repository: Repository, node: Parameters<typeof relationsOf>[1]): ChangeRef[] {
  return (node.closedByPullRequestsReferences?.nodes ?? [])
    .map((pr) => ({ host: TRACKER, id: `${String(pr?.repository?.nameWithOwner ?? repository.scope)}#${pr?.number}` }));
}
