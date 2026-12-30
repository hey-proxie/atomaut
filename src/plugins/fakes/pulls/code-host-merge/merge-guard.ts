/** The operations of the merge guard: branch protection, check runs, how far behind a head is, the rows it closes and the pull request itself. */

import type { CodeHostRows } from "../../../contracts/code-host-rows.types.ts";
import type { BranchPull, GuardPullRead } from "../../../contracts/code-host-rows/record-shapes.types.ts";
import type { FakeRowsWorld } from "../../code-host-rows-world/index.types.ts";
import type { GuardOperations, StateSpelling } from "../code-host-merge.types.ts";
import { openPulls, pullByHead, pullOf, stateOf } from "./merge-world.ts";

/**
 * What the merge guard asks: branch protection, a commit's check runs, the tip of `main`, how far behind it a head is, the rows a pull request closes, the pull request itself, its outcome and a branch's pull request.
 * @param world the seeded world the reads answer from
 */
export function guardOperations(world: FakeRowsWorld): GuardOperations {
  return {
    ...guardRecordOperations(world),
    ...guardPullOperations(world),
  };
}

function guardRecordOperations(world: FakeRowsWorld): Pick<CodeHostRows, "requiredContextsOf" | "checkRunsOfCommit" | "mainTipDateOf" | "behindByOf" | "closingIssuesOf" | "openPullsOfBranch"> {
  return {
    requiredContextsOf: () => world.requiredContexts,
    checkRunsOfCommit: ({ sha }) => [...(pullByHead(world, sha)?.checkRuns ?? [])],
    mainTipDateOf: () => world.mainTip,
    behindByOf: ({ head }) => pullByHead(world, head)?.behindBy ?? 0,
    closingIssuesOf: ({ number }) => [...(pullOf(world, number).closes ?? [])],
    openPullsOfBranch: ({ branch }) => openPulls(world).filter((pull) => pull.headRefName === branch)
      .map((pull): BranchPull => ({ number: pull.number, armed: pull.armed, headRefOid: pull.headRefOid ?? `head-${pull.number}`, reviewDecision: pull.reviewDecision ?? null })),
  };
}

function guardPullOperations(world: FakeRowsWorld): Pick<CodeHostRows, "recentClosesPrsOf" | "pullForGuard" | "pullForCiGate" | "pullOutcomeOf"> {
  return {
    recentClosesPrsOf: () => world.pulls.values().filter((pull) => stateOf(pull) !== "CLOSED").toArray().toSorted((a, b) => b.number - a.number).slice(0, 30)
      .map((pull) => ({ number: pull.number, body: pull.body, resolved: (pull.closes ?? []).map((issue) => issue.number) })),
    pullForGuard: ({ number }) => guardRead(world, number, (state) => state),
    pullForCiGate: ({ number }) => guardRead(world, number, (state) => state.toLowerCase()),
    pullOutcomeOf: ({ number }) => {
      const pull = pullOf(world, number);
      return { state: stateOf(pull), mergedAt: pull.mergedAt, closedAt: pull.closedAt ?? null };
    },
  };
}

/**
 * The pull request as the guard's readiness check reads it, with its state spelled by `spell`: GraphQL's `OPEN`, or the REST pull's `open`.
 * @param world the seeded world, which holds the pull requests
 * @param number the pull request's number
 * @param spell turns the state into the spelling the caller reads
 */
function guardRead(world: FakeRowsWorld, number: number, spell: StateSpelling): GuardPullRead {
  const pull = pullOf(world, number);
  return { pr: { number: pull.number, state: spell(stateOf(pull)), baseRefName: pull.baseRefName ?? "main", headRefOid: pull.headRefOid ?? `head-${pull.number}`, headRefName: pull.headRefName },
    prLabels: [...pull.labels], body: pull.body, author: pull.author ?? null };
}
