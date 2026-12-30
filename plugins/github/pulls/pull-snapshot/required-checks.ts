import type { BaseRuleNode, RequiredCheckNode } from "../pull-node.types.ts";
import type { PullNode } from "../pull-snapshot.types.ts";
import type { RollupSummary } from "./required-checks.types.ts";

/** Sets `isRequired` on each check of `node`'s rollup, true when the base requires the check's name, and answers `node`. It is the only change made to what GitHub answered. */
export function markRequired(node: PullNode): PullNode {
  const required = requiredNamesOf(node.baseRef);
  for (const check of rollupOf(node).checks) if (check !== null && typeof check === "object") check.isRequired = required.has(String(check.name ?? check.context ?? ""));
  return node;
}

/**
 * The checks of the head commit's rollup as far as they were read (every page, unless one could not be), and whether more follow (the rollup is then not all seen). Absent contexts are an empty list.
 * @param node the pull request, as GitHub answered it
 */
export function rollupOf(node: PullNode): RollupSummary {
  const contexts = node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts;
  return { checks: Array.isArray(contexts?.nodes) ? contexts.nodes : [], cut: contexts?.pageInfo?.hasNextPage === true };
}

/**
 * The names of the checks the base branch requires: those of its rulesets (`REQUIRED_STATUS_CHECKS`) and of its branch protection. Each pull request's own base is read, so a stacked pull request is judged by its own.
 * @param baseRef the base branch as GitHub answered it, with its rules and branch protection
 */
export function requiredNamesOf(baseRef: PullNode["baseRef"]): Set<string> {
  const names = new Set<string>();
  const rules = baseRef?.rules?.nodes ?? [];
  for (const rule of rules) if (rule?.type === "REQUIRED_STATUS_CHECKS") requireRuleChecks(names, rule);
  const protectionChecks = baseRef?.branchProtectionRule?.requiredStatusChecks ?? [];
  for (const check of protectionChecks) requireContext(names, check);
  return names;
}

/**
 * Adds the checks a required-status-checks rule names to the required names.
 * @param names the required names gathered so far
 * @param rule the rule, as the query answers it
 */
function requireRuleChecks(names: Set<string>, rule: BaseRuleNode): void {
  const ruleChecks = rule.parameters?.requiredStatusChecks ?? [];
  for (const check of ruleChecks) requireContext(names, check);
}

/**
 * Adds the check's context to the required names when the check carries one.
 *
 * @param names the required names gathered so far
 * @param check the check the query answered, or a rule's required-status-check entry
 */
function requireContext(names: Set<string>, check: RequiredCheckNode): void {
  if (typeof check?.context === "string") names.add(check.context);
}
