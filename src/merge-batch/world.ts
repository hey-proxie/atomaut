/**
 * The code host a simulation runs against (HEY-643): branches, pull requests, approvals, and what the checks say of the commits a branch holds. It is true whatever the queue remembers.
 */
import { pullOf } from "./candidate.ts";
import type { BaseMove, Candidate, CheckedRun, HostHappening, Landing, LivePull, Outcome, Scenario, World } from "./simulator.types.ts";

/** The code host as a scenario starts it. */
export class SimulatedHost implements World {
  readonly starts: readonly string[];
  readonly bases: Record<string, string>;
  readonly contents: Record<string, string[]>;
  readonly pulls: Map<number, LivePull>;
  readonly queue: number[];
  readonly landed: Landing[] = [];

  /** Start with the branches at `bases` and the `pulls` of a scenario, each approved at its head unless it says otherwise. */
  constructor({ bases, pulls }: Scenario) {
    this.starts = Object.values(bases);
    this.bases = { ...bases };
    this.contents = Object.fromEntries(Object.entries(bases).map(([target, commit]) => [target, [commit]]));
    this.pulls = new Map(pulls.map((pull) => [pull.number, { ...pull, approvedHead: pull.approvedHead ?? pull.head }]));
    this.queue = pulls.map(({ number }) => number);
  }

  /** Make `happening` true. A push leaves the approval at the old head; an approval takes the pull request to the back of the queue. */
  happen(happening: HostHappening): void {
    if (happening.kind === "base") this.moveBase(happening);
    else if (happening.kind === "push") this.pulls.set(happening.number, { ...pullOf(this, happening.number), head: happening.head });
    else this.approve(happening.number);
  }

  /** Put `candidate` on its branch at the minute `at`: the branch is then that exact commit. */
  land(candidate: Candidate, at: number): void {
    this.move(candidate.target, candidate.id, candidate.members.map(({ head }) => head));
    this.landed.push({ ...candidate, at });
  }

  /** Move the branch `target` to `commit` from outside, taking what it `reverts` off it. */
  private moveBase({ target, commit, reverts = [] }: BaseMove): void {
    this.contents[target] = this.contents[target].filter((held) => !reverts.includes(held));
    this.move(target, commit, [commit]);
  }

  private approve(number: number): void {
    const pull = pullOf(this, number);
    this.pulls.set(number, { ...pull, approvedHead: pull.head });
    this.queue.splice(this.queue.indexOf(number), 1);
    this.queue.push(number);
  }

  /** Move the branch `target` to `base`, which adds `commits` to it. */
  private move(target: string, base: string, commits: readonly string[]): void {
    this.bases[target] = base;
    this.contents[target] = [...this.contents[target], ...commits];
  }
}

/** What the `cell` of the matrix says in `scenario` of a branch holding `commits`, when the runner has already failed this candidate `earlier` times. PURE. */
export function outcomeOf(scenario: Scenario, { commits, cell, earlier }: CheckedRun): Outcome {
  const held = new Set(commits);
  const isHeld = (needed: readonly string[]): boolean => needed.every((commit) => held.has(commit));
  const unstarted = scenario.unstarted?.find((fault) => isHeld(fault.commits) && earlier < fault.times);
  if (unstarted !== undefined) return { kind: "unstarted", cause: unstarted.cause };
  const failing = scenario.failing?.find((fault) => isHeld(fault.commits) && (fault.platform ?? cell.platform) === cell.platform);
  return failing === undefined ? { kind: "pass" } : { kind: "fail", test: failing.test };
}
