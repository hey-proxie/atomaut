/**
 * A candidate is an exact commit (HEY-643): its identity is the hash of its base commit and its ordered heads, so a pass belongs to that commit only. PURE.
 */
import { createHash } from "node:crypto";

import type { Candidate, Member, World } from "./simulator.types.ts";

const ID_LENGTH = 12;

/** The identity of the commit that `heads`, in order, make on `base`. PURE. */
export const candidateId = (base: string, heads: readonly string[]): string =>
  createHash("sha256").update(JSON.stringify([base, ...heads])).digest("hex").slice(0, ID_LENGTH);

/** The candidate of `numbers`, in order, as `world` has their branch and heads now. PURE. */
export function candidateOf(world: World, numbers: readonly number[]): Candidate {
  const members: Member[] = numbers.map((number) => ({ number, head: pullOf(world, number).head }));
  const { target } = pullOf(world, numbers[0]);
  const base = world.bases[target];
  return { id: candidateId(base, members.map(({ head }) => head)), target, base, members };
}

/** The `base` a candidate for `target` is built on, with no change on it, which is tested to tell a broken base from a bad change. PURE. */
export const baseCandidate = ({ target, base }: Pick<Candidate, "target" | "base">): Candidate => ({ id: candidateId(base, []), target, base, members: [] });

/** Whether the base `commit` of `world` came from outside: the queue neither started on it nor landed it. PURE. */
export const isOutsideBase = (world: World, commit: string): boolean => !world.starts.includes(commit) && world.landed.every(({ id }) => id !== commit);

/** The pull request `number` of `world`. THROWS for one it does not hold. PURE. */
export function pullOf(world: World, number: number) {
  const pull = world.pulls.get(number);
  if (pull === undefined) throw new Error(`the scenario has no pull request #${number}`);
  return pull;
}
