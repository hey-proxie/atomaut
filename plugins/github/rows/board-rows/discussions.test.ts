/** The GraphQL documents of the Discussion reads and writes. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { queryOf, recording, refused, rows, variables } from "./argument-recording.test.support.ts";

test("the Discussion reads and writes send GraphQL documents of the right operation with the variables as `-f` fields, and answer the response's `data`", () => {
  const { run, calls } = recording(JSON.stringify({ data: { answered: true } }));
  assert.deepEqual(rows().discussionCategoriesOf({ owner: "a11ign", name: "a11ign", run }), { answered: true });
  assert.match(queryOf(calls[0]), /^query\(\$owner:String!,\$name:String!\)\{ repository\(owner:\$owner,name:\$name\)\{ id discussionCategories\(first:50\)\{ nodes\{ id slug \} \} \} \}$/);
  assert.deepEqual(variables(calls[0]), { owner: "a11ign", name: "a11ign" });

  rows().discussionEditionsOf({ owner: "a11ign", name: "a11ign", categoryId: "DIC_board", run });
  assert.match(queryOf(calls[1]), /discussions\(first:100,categoryId:\$categoryId,orderBy:\{field:CREATED_AT,direction:DESC\}\)\{ nodes\{ id title url \} \}/);
  assert.deepEqual(variables(calls[1]), { owner: "a11ign", name: "a11ign", categoryId: "DIC_board" }, "the lookup is scoped to the category");

  rows().createDiscussion({ repositoryId: "R_repo", categoryId: "DIC_board", title: "Board report — 2026-09-14", body: "# the edition\n\nverbatim", run });
  assert.match(queryOf(calls[2]), /^mutation\(\$repositoryId:ID!,\$categoryId:ID!,\$title:String!,\$body:String!\)\{ createDiscussion\(input:\{repositoryId:\$repositoryId,categoryId:\$categoryId,title:\$title,body:\$body\}\)\{ discussion\{ url \} \} \}$/);
  assert.deepEqual(variables(calls[2]), { repositoryId: "R_repo", categoryId: "DIC_board", title: "Board report — 2026-09-14", body: "# the edition\n\nverbatim" }, "the body travels verbatim");

  rows().updateDiscussion({ discussionId: "D_today", body: "the new body", run });
  assert.match(queryOf(calls[3]), /^mutation\(\$discussionId:ID!,\$body:String!\)\{ updateDiscussion\(input:\{discussionId:\$discussionId,body:\$body\}\)\{ discussion\{ url \} \} \}$/);
  assert.deepEqual(variables(calls[3]), { discussionId: "D_today", body: "the new body" });
});

test("a refused Discussion call throws (a GraphQL error exits non-zero as well as a refused request), so a failed read is never an empty list of editions", () => {
  assert.throws(() => rows().discussionEditionsOf({ owner: "a", name: "b", categoryId: "C", run: refused }), /Command failed/);
  assert.throws(() => rows().createDiscussion({ repositoryId: "R", categoryId: "C", title: "t", body: "b", run: refused }), /Command failed/);
  assert.throws(() => rows().discussionCategoriesOf({ owner: "a", name: "b", run: () => "not json" }), SyntaxError);
});
