/** The reads and writes of a row's labels and comments, which answer promises. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import type { FakeRowsWorld } from "../../code-host-rows-world/index.types.ts";
import { iso, rowIn } from "./world-rows.ts";

export function rowOperations(world: FakeRowsWorld): Pick<CodeHostRows, "readRowAsync" | "commentOnRowAsync" | "removeLabelAsync" | "addLabelAsync" | "issueCommentsAsync"> {
  return {
    readRowAsync: async ({ repo: repository, number }) => readRowOf(world, repository, number),
    commentOnRowAsync: async (request) => addCommentTo(world, request),
    removeLabelAsync: async (request) => removeLabelFrom(world, request),
    addLabelAsync: async (request) => addLabelTo(world, request),
    issueCommentsAsync: async ({ repo: repository, number }) => rowIn(world, repository, number).comments.map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, authorAssociation: c.association ?? "NONE", author: { login: c.author ?? "" } })),
  };
}

function readRowOf(world: FakeRowsWorld, repository: string, number: number) {
  const row = rowIn(world, repository, number);
  return { state: row.state.toLowerCase(), labels: [...row.labels], comments: row.comments.map((c) => ({ body: c.body, createdAt: c.createdAt, authorAssociation: c.association ?? "NONE" })) };
}

function addCommentTo(world: FakeRowsWorld, { repo: repository, number, body }: Parameters<CodeHostRows["commentOnRowAsync"]>[0]): void {
  rowIn(world, repository, number).comments.push({ id: world.takeCommentId(), body, createdAt: iso(world), association: world.reports.messaging.commenterAssociation });
}

function removeLabelFrom(world: FakeRowsWorld, { repo: repository, number, label }: Parameters<CodeHostRows["removeLabelAsync"]>[0]): void {
  const row = rowIn(world, repository, number);
  row.labels = row.labels.filter((existing) => existing !== label);
}

function addLabelTo(world: FakeRowsWorld, { repo: repository, number, label }: Parameters<CodeHostRows["addLabelAsync"]>[0]): void {
  const row = rowIn(world, repository, number);
  if (!row.labels.includes(label)) row.labels.push(label);
}
