/** The reads of comments: the editions counted, an issue's bodies, a comment's author and the headed comments of a row. */

import type { FakeRowsWorld } from "../../code-host-rows.ts";
import type { Operations } from "../code-host-board.types.ts";
import { commentsOfRow } from "./board-world.ts";

export function commentReadings(world: FakeRowsWorld): Pick<Operations, "editionCommentCountOf" | "commentBodiesOfIssue" | "commentAuthorOf" | "headedCommentIdsText"> {
  return {
    editionCommentCountOf: editionCommentCountReading(world),
    commentBodiesOfIssue: commentBodiesReading(world),
    commentAuthorOf: commentAuthorReading(world),
    headedCommentIdsText: headedCommentIdsReading(world),
  };
}

function editionCommentCountReading(world: FakeRowsWorld): Operations["editionCommentCountOf"] {
  return ({ repo, issue, since, title }) => commentsOfRow(world, repo, issue).filter((c) => c.body.startsWith(title) && Date.parse(c.createdAt) >= Date.parse(since)).length;
}

function commentBodiesReading(world: FakeRowsWorld): Operations["commentBodiesOfIssue"] {
  return ({ repo, number }) => commentsOfRow(world, repo, number).map((c) => c.body);
}

function commentAuthorReading(world: FakeRowsWorld): Operations["commentAuthorOf"] {
  return ({ id }) => {
    const found = world.rows.values().flatMap((row) => row.comments).find((comment) => String(comment.id) === id);
    if (found === undefined) throw new Error(`the fake holds no comment ${id}`);
    return found.author ?? "";
  };
}

function headedCommentIdsReading(world: FakeRowsWorld): Operations["headedCommentIdsText"] {
  return ({ repo, row, since, heading }) => commentsOfRow(world, repo, row).filter((c) => c.body.startsWith(heading) && Date.parse(c.createdAt) >= Date.parse(since)).map((c) => `${c.id}\n`).join("");
}
