// @ts-check

import type { FakeRowsWorld } from "../code-host-rows.ts";
import type { FakeDora, Operations } from "./code-host-dora.types.ts";

export const emptyDora = (): FakeDora => ({ commits: new Map(), releases: new Map(), issuesEnabled: new Map(), ranges: new Map(), merges: new Map(), unreadable: new Map() });

/**
 * Returns what the world holds for `what`. A repository or a ref the world holds nothing for is a refused read, never an empty one: "could not ask" is not "no release".
 * @param held what the world holds, or undefined when it holds none
 * @param what the thing asked for, named in the refusal
 */
const seeded = <T>(held: T | undefined, what: string): T => {
  if (held === undefined) throw new Error(`the fake holds no ${what}`);
  return held;
};

const throwIfUnreadable = (dora: FakeDora, repository: string): void => {
  const refusal = dora.unreadable.get(repository);
  if (refusal !== undefined) throw refusal;
};

const commitTextOf = (dora: FakeDora, repository: string, ref: string): string => {
  throwIfUnreadable(dora, repository);
  const commit = seeded(dora.commits.get(`${repository}@${ref}`), `commit ${repository}@${ref}`);
  return `${commit.sha} ${commit.parents.join(",")}\n`;
};

const releasesIn = (dora: FakeDora, repository: string) => (throwIfUnreadable(dora, repository), structuredClone(seeded(dora.releases.get(repository), `releases of ${repository}`)));

const isIssuesEnabledIn = (dora: FakeDora, repository: string): boolean => (throwIfUnreadable(dora, repository), dora.issuesEnabled.get(repository) ?? true);

const rangeIn = (dora: FakeDora, repository: string, span: string) =>
  (throwIfUnreadable(dora, repository), structuredClone(seeded(dora.ranges.get(`${repository}@${span}`), `comparison ${repository}@${span}`)));

const mergeIn = (dora: FakeDora, repository: string, number: number) =>
  (throwIfUnreadable(dora, repository), structuredClone(seeded(dora.merges.get(`${repository}#${number}`), `merge of ${repository}#${number}`)));

export function doraOperations(world: FakeRowsWorld): Operations {
  const dora = world.reports.dora;
  return {
    commitAndParentsTextOf: ({ repo, ref }) => commitTextOf(dora, repo, ref),
    releasesOf: ({ repo }) => releasesIn(dora, repo),
    hasIssuesEnabled: ({ repo }) => isIssuesEnabledIn(dora, repo),
    compareRangeOf: ({ repo, base, head }) => rangeIn(dora, repo, `${base}...${head}`),
    pullMergeOf: ({ repo, number }) => mergeIn(dora, repo, number),
  };
}
