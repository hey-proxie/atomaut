/**
 * Which changes are tested together (HEY-643): up to three in the order the queue has them. PURE.
 */
import { baseCandidate, pullOf } from "./candidate.ts";
import type { Facts, Forming, LivePull, Member, Waiting, World } from "./simulator.types.ts";
import { resultsOf } from "./verdict.ts";

export const GROUP_SIZE = 3;

/** The numbers of the pull requests of `world` that have landed. PURE. */
export const landedNumbers = (world: World): Set<number> => new Set(world.landed.flatMap(({ members }) => members.map(({ number }) => number)));

/**
 * The next group of `facts`: the changes in queue order, each compatible with those before it. A change that is not ready is passed over; the first ready one that cannot join ends the group, so none jumps ahead of it. PURE.
 */
export function nextGroup(facts: Facts): number[] {
  const landed = landedNumbers(facts.world);
  const group: LivePull[] = [];
  for (const number of facts.world.queue) {
    const pull = pullOf(facts.world, number);
    if (isReady(pull, { facts, landed, group }) && !isJoined(group, pull, facts.groupSize ?? GROUP_SIZE)) break;
  }
  return group.map(({ number }) => number);
}

/** Whether `pull` can be tested now by the `facts`: neither held back nor among the `landed`, and what it depends on landed or ahead of it in the `group`. PURE. */
function isReady(pull: LivePull, { facts, landed, group }: Forming): boolean {
  if (landed.has(pull.number) || heldBack(pull, facts) !== null) return false;
  const under = new Set([...landed, ...group.map(({ number }) => number)]);
  return new Set(pull.after).isSubsetOf(under);
}

/** Add `pull` to `group` when it holds fewer than `size` and is compatible with each of it; says whether it did. */
function isJoined(group: LivePull[], pull: LivePull, size: number): boolean {
  if (group.length === size || group.some((member) => !areCompatible(member, pull))) return false;
  group.push(pull);
  return true;
}

/** Whether `one` and `other` may be tested in one group: one branch to land on, and no file in common. A change whose files are not known may share any. PURE. */
const areCompatible = (one: LivePull, other: LivePull): boolean => one.target === other.target && haveNoFileInCommon(one.files, other.files);

const haveNoFileInCommon = (one: LivePull["files"], other: LivePull["files"]): boolean => one !== null && other !== null && one.every((file) => !other.includes(file));

/** Why the pull request `pull` cannot be tested at its head by `world` and `log`, whatever it depends on, or null when it can. PURE. */
function heldBack(pull: LivePull, { world, log }: Pick<Facts, "world" | "log">): string | null {
  if (pull.approvedHead !== pull.head) return "its approval is not for its head";
  const base = resultsOf(log, baseCandidate({ target: pull.target, base: world.bases[pull.target] }).id);
  if (base.some(({ outcome }) => outcome.kind === "fail")) return `the base of ${pull.target} fails its checks`;
  const isThis = ({ number, head }: Member): boolean => number === pull.number && head === pull.head;
  if (log.some((entry) => entry.kind === "returned" && isThis(entry.member))) return "returned to its worker";
  const isStopped = log.some((entry) => entry.kind === "stopped" && entry.candidate.members.some((member) => isThis(member)));
  return isStopped ? "stopped: the runner failed twice" : null;
}

/** The members of `group` that `numbers` need under them in `world`, themselves included, in the group's order. PURE. */
export function withDependencies(world: World, group: readonly number[], numbers: readonly number[]): number[] {
  let needed = new Set(numbers);
  for (const number of group.toReversed()) {
    if (needed.has(number)) needed = needed.union(new Set(pullOf(world, number).after));
  }
  return group.filter((number) => needed.has(number));
}

/** Each pull request of `world` that has not landed, with why by `log`. PURE. */
export function waitingOf({ world, log }: Facts): Waiting[] {
  const landed = landedNumbers(world);
  return world.queue.filter((number) => !landed.has(number)).map((number) => {
    const pull = pullOf(world, number);
    const missing = pull.after.filter((other) => !landed.has(other));
    return { number, why: heldBack(pull, { world, log }) ?? `waits for ${missing.map((other) => `#${other}`).join(", ")}` };
  });
}
