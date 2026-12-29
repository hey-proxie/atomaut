/**
 * The fake Linear's labels: it answers the look-up by the request's own variables, as Linear would, so a query that asks the wrong names or team finds nothing.
 */
import assert from "node:assert/strict";

import type { LabelOver, LookupVariables } from "./fake-labels.test.support.types.ts";
import type { FoundLabel } from "./team-label.types.ts";
import type { LinearCalls } from "./tracker-writes.types.ts";

/**
 * A label Linear holds: the workspace's, in no group and no group itself, unless `over` says otherwise.
 * @param id its id
 * @param name its name
 * @param over how it differs
 */
export const label = (id: string, name: string, over: LabelOver = {}): FoundLabel => ({
  id, name, isGroup: over.isGroup ?? false, team: over.team === undefined ? null : { id: over.team }, parent: over.parent === undefined ? null : { name: over.parent },
});

/** A Linear's calls that answer the label look-up from `held`. */
export function fakeLabels(held: readonly FoundLabel[]): Pick<LinearCalls, "query"> {
  return {
    query: async <T>(text: string, variables: Record<string, unknown>) => {
      assert.match(text, /issueLabels\(first: 50, filter: \{ name: \{ in: \$names \}, or: \[\{ team: \{ id: \{ eq: \$team \} \} \}, \{ team: \{ null: true \} \}\] \}\)/);
      assert.match(text, /nodes \{ id name isGroup team \{ id \} parent \{ name \} \} /);
      return { issueLabels: { nodes: labelsAsked(held, variables) } } as T;
    },
  };
}

/** The labels of `held` that the look-up's `variables` ask for: of one of the names, and of the team or the workspace. */
export function labelsAsked(held: readonly FoundLabel[], variables: Record<string, unknown>): FoundLabel[] {
  const { names, team } = variables as LookupVariables;
  return held.filter((each) => names.includes(each.name) && (each.team === null || each.team.id === team));
}
