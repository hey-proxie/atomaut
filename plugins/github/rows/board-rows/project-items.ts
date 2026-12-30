/** The GraphQL reads of the project's items. */

import type { BoardItemsPageArguments, TouchedItemTextArguments } from "../board-rows.types.ts";

const ITEMS_QUERY = `
  query($owner: String!, $number: Int!, $cursor: String) {
    organization(login: $owner) {
      projectV2(number: $number) {
        # #1996: THE LIVE VOCABULARY, IN THE QUERY THAT WAS ALREADY BEING SENT -- so the drift check
        # below costs no extra call and cannot be skipped for budget. Nothing read the option list until
        # this row, which is how the board came to offer no "Done" at all while the code wrote it on
        # every close.
        #
        # CHECKED AGAINST #747's WARNING rather than assumed past it: that header is about a CONNECTION
        # nested inside items(first: 100) being narrowed to a shared budget without saying so. This is a
        # single node with a plain list, not a connection, and it sits beside items rather than inside
        # it -- but the empirical check is the one that counts, and it is free: readyRowsMissingStatus
        # refuses the whole snapshot if any open ready row comes back without a Status, and a full run
        # against the live board after this landed did not refuse.
        field(name: "Status") {
          ... on ProjectV2SingleSelectField { options { name } }
        }
        items(first: 100, after: $cursor) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id
            content { ... on Issue { number title state } }
            fieldValues(first: 20) {
              nodes {
                ... on ProjectV2ItemFieldSingleSelectValue {
                  name
                  field { ... on ProjectV2FieldCommon { name } }
                }
              }
            }
          }
        }
      }
    }
  }
`;

/**
 * #1275: ONE ISSUE'S ITEM ON THIS PROJECT, AND THE PROJECT ITSELF, IN ONE REQUEST.
 *
 * `user.projectV2` is asked for although only its presence is read. CI's token cannot read the user-owned
 * Project (#546), and the close path classifies that refusal by GraphQL's own
 * `NOT_FOUND (organization.projectV2): Could not resolve to a ProjectV2 with the number N` (`settle-closed-status.ts`'s
 * `refusalCause`). Measured live 2026-09-13 with project 999: exit 1, `data.organization.projectV2: null`, and exactly
 * that error, while `repository.issue` still answered. What a token that cannot see the Project gets back for
 * `projectItems` ALONE is not measured -- this host's token can read it -- so the Project is named in the request,
 * where its refusal is already classified, rather than inferred from an item list.
 *
 * `totalCount` is asked for so a list shorter than its own count refuses rather than reads as "not on the board".
 */
const TOUCHED_ITEM_QUERY = `
  query($owner: String!, $name: String!, $project: Int!, $issue: Int!) {
    organization(login: $owner) { projectV2(number: $project) { id } }
    repository(owner: $owner, name: $name) {
      issue(number: $issue) {
        number title state
        projectItems(first: 10) {
          totalCount
          nodes {
            id
            project { number }
            fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
          }
        }
      }
    }
  }
`;

/**
 * One page of the project's items, from `cursor` or the first, as the text GitHub answered. THROWS when the read is refused; the failed process's stdout carries GraphQL's own error.
 *
 * @param input the arguments of the read
 * @param input.owner the project's owner
 * @param input.number the project's number
 * @param input.cursor the cursor to read from, or null for the first page
 * @param input.run the runner that asks gh for the answer
 */
export function boardItemsPageOf({ owner, number, cursor, run }: BoardItemsPageArguments): string {
  const arguments_ = ["api", "graphql", "-f", `query=${ITEMS_QUERY}`, "-f", `owner=${owner}`, "-F", `number=${number}`];
  if (cursor) arguments_.push("-f", `cursor=${cursor}`);
  return run(arguments_);
}

/**
 * One issue's item on the project, and the project itself, in one request, as the text GitHub answered. THROWS when the read is refused.
 *
 * @param input the arguments of the read
 * @param input.owner the owner of the project and the repository
 * @param input.repo the repository as `owner/name`
 * @param input.project the project's number
 * @param input.issue the issue's number
 * @param input.run the runner that asks gh for the answer
 */
export function touchedItemTextOf({ owner, repo, project, issue, run }: TouchedItemTextArguments): string {
  return run(["api", "graphql", "-f", `query=${TOUCHED_ITEM_QUERY}`, "-f", `owner=${owner}`, "-f", `name=${repo.split("/", 2)[1]}`, "-F", `project=${project}`, "-F", `issue=${issue}`]);
}
