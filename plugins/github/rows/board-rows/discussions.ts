/** The GitHub Discussions reads and writes, in GraphQL. */

import type { CreatedDiscussionAnswer, DiscussionCategoriesAnswer, DiscussionEditionsAnswer } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { CreateDiscussionArguments, DiscussionCategoriesArguments, DiscussionEditionsArguments, UpdateDiscussionArguments } from "../board-rows.types.ts";

const CATEGORIES = "query($owner:String!,$name:String!){ repository(owner:$owner,name:$name){ id "
  + "discussionCategories(first:50){ nodes{ id slug } } } }";
const EDITIONS = "query($owner:String!,$name:String!,$categoryId:ID!){ repository(owner:$owner,name:$name){ "
  + "discussions(first:100,categoryId:$categoryId,orderBy:{field:CREATED_AT,direction:DESC}){ "
  + "nodes{ id title url } } } }";
const CREATE = "mutation($repositoryId:ID!,$categoryId:ID!,$title:String!,$body:String!){ createDiscussion("
  + "input:{repositoryId:$repositoryId,categoryId:$categoryId,title:$title,body:$body}){ discussion{ url } } }";
const UPDATE = "mutation($discussionId:ID!,$body:String!){ "
  + "updateDiscussion(input:{discussionId:$discussionId,body:$body}){ discussion{ url } } }";

/**
 * The repository and its Discussion categories (id and slug of each).
 *
 * @param input the arguments of the read
 * @param input.owner the repository's owner
 * @param input.name the repository's name
 * @param input.run the runner that asks gh for the answer
 */
export function discussionCategoriesOf({ owner, name, run }: DiscussionCategoriesArguments): DiscussionCategoriesAnswer {
  return graphql(run, CATEGORIES, { owner, name });
}

/**
 * One GraphQL document and its variables, the response's `data`. THROWS on a refusal: a GraphQL error exits non-zero as well as a refused request, so a failed read is never an empty list of editions.
 *
 * @param run the runner that asks gh for the answer
 * @param query the GraphQL document
 * @param variables the document's variables, by name
 */
function graphql<Data>(run: RowsRun, query: string, variables: Record<string, string>): Data {
  const arguments_ = ["api", "graphql", "-f", `query=${query}`];
  for (const [key, value] of Object.entries(variables)) arguments_.push("-f", `${key}=${value}`);
  return JSON.parse(run(arguments_)).data;
}

/**
 * The newest hundred Discussions of a category (id, title, url of each).
 *
 * @param input the arguments of the read
 * @param input.owner the repository's owner
 * @param input.name the repository's name
 * @param input.categoryId the category's id
 * @param input.run the runner that asks gh for the answer
 */
export function discussionEditionsOf({ owner, name, categoryId, run }: DiscussionEditionsArguments): DiscussionEditionsAnswer {
  return graphql(run, EDITIONS, { owner, name, categoryId });
}

/**
 * Creates a Discussion; answers the response's `data` (`createDiscussion.discussion.url`).
 *
 * @param input the arguments of the write
 * @param input.repositoryId the repository's id
 * @param input.categoryId the category the Discussion is created in
 * @param input.title the Discussion's title
 * @param input.body the Discussion's body
 * @param input.run the runner that asks gh for the answer
 */
export function createDiscussion({ repositoryId, categoryId, title, body, run }: CreateDiscussionArguments): CreatedDiscussionAnswer {
  return graphql(run, CREATE, { repositoryId, categoryId, title, body });
}

/**
 * Replaces the body of a Discussion; answers the response's `data`.
 *
 * @param input the arguments of the write
 * @param input.discussionId the Discussion's id
 * @param input.body the new body
 * @param input.run the runner that asks gh for the answer
 */
export function updateDiscussion({ discussionId, body, run }: UpdateDiscussionArguments): unknown {
  return graphql(run, UPDATE, { discussionId, body });
}
