// @ts-check
/** Whether a named condition has become true, read off the facts the gate gathered. Relative imports only: `work-gate.ts` imports this file before any build. */
import type { WaitFacts } from "../holds/wait-condition.types.ts";
import { isItemWait } from "./declared-waits.ts";
import type { NpmWait, TagWait, Wait } from "./waiting-for-parsing.types.ts";

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?(?:\+[\w.-]+)?$/;

/**
 * HAS THE CONDITION THIS WAIT NAMES BECOME TRUE? `true` is "the reason is gone", `false` is "it still stands", and `null` is "cannot
 * say": a reference nobody read, a `manual` wait, one outside the grammar. NEVER read `null` as true or as false: a refused read is a
 * stated unknown, and treating it as resolved would release a freeze on a 403.
 *
 * `merged` on an item that closed UNMERGED is `false`, not `true`: the condition can no longer come true, which is a different
 * defect (a wait that will never end) and is not decided here.
 * @param wait the wait whose condition is read
 * @param facts the WaitFacts the gate read
 * @returns whether the condition holds, or null when it cannot be read
 */
export function conditionHolds(wait: Wait, facts: WaitFacts): boolean | null {
  if (wait.state === "manual" || wait.state === "unreadable") return null;
  if (!isItemWait(wait)) return releaseHolds(wait, facts);
  const fact = Object.hasOwn(facts.items, wait.key) ? facts.items[wait.key] : null;
  if (fact === null) return null;
  if (wait.state === "closed") return fact.state !== "open";
  if (wait.state === "merged") return fact.state === "merged";
  const has = fact.labels.includes(wait.label ?? "");
  return wait.state === "labelled" ? has : !has;
}

/**
 * A RELEASE FACT, READ OFF THE FACTS THE TICK GATHERED. `published` is a version on that dist-tag; `latest = next` is both dist-tags naming
 * the SAME version (and so false while `next` is ahead, the state a release channel sits in until qualification promotes it).
 * A release is read from the registry or the remote, never from a workflow's log. A `>= x.y.z` floor says which version counts, since a wait with no
 * floor is true for any version on the tag. A version that cannot be compared is an unknown, never true.
 * @param wait the release wait
 * @param facts the WaitFacts the gate read
 * @returns whether the release holds, or null when the fact was not read
 */
function releaseHolds(wait: NpmWait | TagWait, facts: WaitFacts): boolean | null {
  const fact = facts.releases !== undefined && Object.hasOwn(facts.releases, wait.key) ? facts.releases[wait.key] : null;
  if (wait.state === "tagged") return typeof fact === "boolean" ? fact : null;
  if (fact === null || typeof fact !== "object") return null;
  const version = (tag: string) => (typeof fact[tag] === "string" && fact[tag] !== "" ? fact[tag] : null);
  if (wait.state === "published") {
    const onTag = version(wait.distTag);
    return onTag === null || wait.floor === undefined ? onTag !== null : versionAtLeast(onTag, wait.floor);
  }
  return version("latest") !== null && version("latest") === version("next");
}

/**
 * WHETHER A VERSION IS AT LEAST A FLOOR, by `major.minor.patch`; a PRERELEASE sorts below the release it precedes (`0.2.0-next.1` is below `0.2.0`).
 * @param version the version to test, as `x.y.z` with an optional prerelease
 * @param floor the version it must reach, as `x.y.z`
 * @returns whether it is at least the floor, or null when either is not a version
 */
export function versionAtLeast(version: string, floor: string): boolean | null {
  const versionMatch = SEMVER.exec(version);
  const floorMatch = SEMVER.exec(floor);
  if (!versionMatch || !floorMatch) return null;
  for (const part of [1, 2, 3]) {
    const difference = Number(versionMatch[part]) - Number(floorMatch[part]);
    if (difference !== 0) return difference > 0;
  }
  return versionMatch[4] === undefined;
}
